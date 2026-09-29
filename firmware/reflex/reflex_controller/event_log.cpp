#include "event_log.h"

#include <SD.h>
#include <esp_random.h>
#include <esp_task_wdt.h>

#include "app_log.h"
#include "card_db.h"
#include "crc32_util.h"
#include "oled_display.h"
#include "rtc_clock.h"

extern TaskHandle_t g_networkTaskHandle;

static constexpr const char *LOG_PATH = "/events.bin";
static constexpr uint32_t LOG_MAGIC = 0x31474C52;  // "RLG1"
static constexpr uint32_t LOG_FORMAT = 1;
static constexpr uint32_t HEADER_SLOT_SIZE = 512;
static constexpr uint32_t RECORDS_OFFSET = 2 * HEADER_SLOT_SIZE;
static constexpr uint32_t RECORD_SIZE = 32;
static constexpr uint32_t LOG_FILE_SIZE = RECORDS_OFFSET + EVENT_LOG_CAPACITY * RECORD_SIZE;

struct __attribute__((packed)) LogHeader {
  uint32_t magic;
  uint32_t format;
  uint32_t capacity;
  uint32_t epoch;
  uint32_t seq;         // the valid copy with the higher seq wins
  uint32_t lastIdHint;  // every id <= hint is on the card; recovery scans forward from it
  uint32_t ackedId;
  uint32_t lost;
  uint32_t crc;
};

struct __attribute__((packed)) LogRecord {
  uint32_t id;
  uint32_t timestamp;
  uint8_t uid[UID_LEN];
  uint8_t doorId;
  uint8_t eventType;
  uint8_t reason;
  uint8_t flags;
  uint8_t reserved[9];
  uint32_t crc;
};
static_assert(sizeof(LogRecord) == RECORD_SIZE, "record size");

static QueueHandle_t s_queue = nullptr;
static SemaphoreHandle_t s_mutex = nullptr;
static File s_file;
static bool s_persistent = false;

static uint32_t s_epoch = 0;
static uint32_t s_lastId = 0;
static uint32_t s_ackedId = 0;
static uint32_t s_lost = 0;
static volatile uint32_t s_dropped = 0;
static uint32_t s_headerSeq = 0;
static bool s_checkpointDirty = false;
static uint32_t s_lastCheckpointMs = 0;

// RAM fallback when the SD card is missing or failed.
static Event *s_ram = nullptr;

static Event s_recent[RECENT_EVENTS];
static size_t s_recentHead = 0;
static size_t s_recentCount = 0;

// ---------------------------------------------------------------------------
// File helpers (caller holds s_mutex)
// ---------------------------------------------------------------------------

static uint32_t slotOffset(uint32_t id) {
  return RECORDS_OFFSET + ((id - 1) % EVENT_LOG_CAPACITY) * RECORD_SIZE;
}

static bool readAt(uint32_t offset, void *buf, size_t len) {
  return s_file.seek(offset) && s_file.read(static_cast<uint8_t *>(buf), len) == len;
}

static bool writeAt(uint32_t offset, const void *buf, size_t len) {
  return s_file.seek(offset) && s_file.write(static_cast<const uint8_t *>(buf), len) == len;
}

static bool readRecord(uint32_t id, Event &ev) {
  LogRecord r;
  if (!readAt(slotOffset(id), &r, sizeof(r))) {
    return false;
  }
  if (r.id != id || r.crc != crc32Of(&r, offsetof(LogRecord, crc))) {
    return false;
  }
  ev.id = r.id;
  ev.timestamp = r.timestamp;
  memcpy(ev.uid, r.uid, UID_LEN);
  ev.doorId = r.doorId;
  ev.eventType = r.eventType;
  ev.reason = r.reason;
  ev.flags = r.flags;
  return true;
}

static bool writeRecord(const Event &ev) {
  LogRecord r = {};
  r.id = ev.id;
  r.timestamp = ev.timestamp;
  memcpy(r.uid, ev.uid, UID_LEN);
  r.doorId = ev.doorId;
  r.eventType = ev.eventType;
  r.reason = ev.reason;
  r.flags = ev.flags;
  r.crc = crc32Of(&r, offsetof(LogRecord, crc));
  if (!writeAt(slotOffset(ev.id), &r, sizeof(r))) {
    return false;
  }
  s_file.flush();
  return true;
}

static bool writeHeader() {
  LogHeader h = {};
  h.magic = LOG_MAGIC;
  h.format = LOG_FORMAT;
  h.capacity = EVENT_LOG_CAPACITY;
  h.epoch = s_epoch;
  h.seq = ++s_headerSeq;
  h.lastIdHint = s_lastId;
  h.ackedId = s_ackedId;
  h.lost = s_lost;
  h.crc = crc32Of(&h, offsetof(LogHeader, crc));
  // Alternate between two slots: a power cut during the write leaves the other one intact.
  if (!writeAt((h.seq & 1) * HEADER_SLOT_SIZE, &h, sizeof(h))) {
    return false;
  }
  s_file.flush();
  return true;
}

static bool readHeader(LogHeader &out) {
  bool found = false;
  for (uint32_t slot = 0; slot < 2; slot++) {
    LogHeader h;
    if (!readAt(slot * HEADER_SLOT_SIZE, &h, sizeof(h))) {
      continue;
    }
    if (h.magic != LOG_MAGIC || h.format != LOG_FORMAT || h.capacity != EVENT_LOG_CAPACITY ||
        h.crc != crc32Of(&h, offsetof(LogHeader, crc))) {
      continue;
    }
    if (!found || h.seq > out.seq) {
      out = h;
      found = true;
    }
  }
  return found;
}

// Zero-filled preallocation: the file never changes size afterwards, so appends do not
// touch the FAT, and stale data from an old file can never pass as a valid record.
static bool createLogFile() {
  LOGI("events", "creating %s (%lu KB), this takes a few seconds", LOG_PATH, (unsigned long)(LOG_FILE_SIZE / 1024));
  SD.remove(LOG_PATH);
  File f = SD.open(LOG_PATH, FILE_WRITE);
  if (!f) {
    return false;
  }
  static uint8_t zeros[4096];
  memset(zeros, 0, sizeof(zeros));
  for (uint32_t done = 0; done < LOG_FILE_SIZE; done += sizeof(zeros)) {
    size_t chunk = min<uint32_t>(sizeof(zeros), LOG_FILE_SIZE - done);
    if (f.write(zeros, chunk) != chunk) {
      f.close();
      return false;
    }
    vTaskDelay(1);
  }
  f.close();
  return true;
}

static bool openLog() {
  bool fresh = false;
  File probe = SD.open(LOG_PATH, FILE_READ);
  bool sizeOk = probe && probe.size() == LOG_FILE_SIZE;
  if (probe) {
    probe.close();
  }
  if (!sizeOk) {
    if (!createLogFile()) {
      return false;
    }
    fresh = true;
  }
  s_file = SD.open(LOG_PATH, "r+");
  if (!s_file) {
    return false;
  }

  LogHeader h;
  if (fresh || !readHeader(h)) {
    if (!fresh) {
      LOGW("events", "log header damaged, starting a new epoch");
    }
    s_epoch = esp_random() | 1;
    s_lastId = 0;
    s_ackedId = 0;
    s_lost = 0;
    s_headerSeq = 0;
    return writeHeader();
  }

  s_epoch = h.epoch;
  s_headerSeq = h.seq;
  s_ackedId = h.ackedId;
  s_lost = h.lost;
  s_lastId = h.lastIdHint;
  // Records written after the last checkpoint: walk forward while ids continue.
  Event ev;
  while (readRecord(s_lastId + 1, ev)) {
    s_lastId++;
  }
  if (s_ackedId > s_lastId) {
    s_ackedId = s_lastId;
  }
  return true;
}

// Caller holds s_mutex (or runs before the tasks start).
static void switchToRam(const char *why) {
  LOGE("events", "SD log unavailable (%s): events are kept in RAM until reboot", why);
  if (s_file) {
    s_file.close();
  }
  s_persistent = false;
  if (s_ram == nullptr) {
    s_ram = static_cast<Event *>(calloc(EVENT_RAM_CAPACITY, sizeof(Event)));
  }
  // Unsent events that were only on the card cannot be read any more.
  if (s_lastId > s_ackedId) {
    s_lost += s_lastId - s_ackedId;
    s_ackedId = s_lastId;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

bool eventLogInit(bool sdAvailable) {
  s_queue = xQueueCreate(EVENT_QUEUE_LEN, sizeof(Event));
  s_mutex = xSemaphoreCreateMutex();
  if (s_queue == nullptr || s_mutex == nullptr) {
    return false;
  }
  if (sdAvailable && openLog()) {
    s_persistent = true;
    s_lastCheckpointMs = millis();
    LOGI("events", "epoch=%lu last=%lu acked=%lu", (unsigned long)s_epoch, (unsigned long)s_lastId,
         (unsigned long)s_ackedId);
  } else {
    s_epoch = esp_random() | 1;
    switchToRam(sdAvailable ? "open failed" : "no card");
  }
  return s_ram != nullptr || s_persistent;
}

void eventLogShutdown() {
  if (s_mutex == nullptr || xSemaphoreTake(s_mutex, pdMS_TO_TICKS(1000)) != pdTRUE) {
    return;
  }
  if (s_persistent) {
    writeHeader();
    s_file.close();
    s_persistent = false;
  }
  xSemaphoreGive(s_mutex);
}

bool eventEmit(EventType type, uint8_t door, const uint8_t *uid, uint8_t reason) {
  Event ev = {};
  ev.timestamp = static_cast<uint32_t>(time(nullptr));
  ev.doorId = door;
  ev.eventType = type;
  ev.reason = reason;
  ev.flags = clockTimeValid() ? EVENT_FLAG_TIME_VALID : 0;
  if (uid != nullptr) {
    memcpy(ev.uid, uid, UID_LEN);
  }
  if (s_queue == nullptr || xQueueSend(s_queue, &ev, 0) != pdTRUE) {
    s_dropped = s_dropped + 1;
    return false;
  }
  return true;
}

static void appendEvent(Event &ev) {
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  ev.id = s_lastId + 1;
  if (s_persistent && !writeRecord(ev)) {
    switchToRam("write failed");
  }
  if (!s_persistent) {
    s_ram[(ev.id - 1) % EVENT_RAM_CAPACITY] = ev;
  }
  s_lastId = ev.id;
  s_recent[s_recentHead] = ev;
  s_recentHead = (s_recentHead + 1) % RECENT_EVENTS;
  if (s_recentCount < RECENT_EVENTS) {
    s_recentCount++;
  }
  uint32_t capacity = s_persistent ? EVENT_LOG_CAPACITY : EVENT_RAM_CAPACITY;
  if (s_lastId - s_ackedId > capacity) {
    // The oldest unsent event has just been overwritten.
    s_lost += s_lastId - s_ackedId - capacity;
    s_ackedId = s_lastId - capacity;
  }
  s_checkpointDirty = true;
  xSemaphoreGive(s_mutex);
}

const char *eventTypeName(uint8_t type) {
  switch (type) {
    case EVT_ACCESS_GRANTED: return "ACCESS GRANTED";
    case EVT_ACCESS_DENIED: return "ACCESS DENIED";
    case EVT_BUTTON_EXIT: return "EXIT BUTTON";
    case EVT_DOOR_FORCED: return "DOOR FORCED";
    case EVT_DOOR_OPEN_TOO_LONG: return "DOOR OPEN TOO LONG";
    case EVT_DOOR_OPENED: return "DOOR OPENED";
    case EVT_DOOR_CLOSED: return "DOOR CLOSED";
    case EVT_REMOTE_OPEN: return "REMOTE OPEN";
    case EVT_CONTROLLER_START: return "CONTROLLER START";
    default: return "UNKNOWN";
  }
}

const char *denyReasonName(uint8_t reason) {
  switch (reason) {
    case DENY_UNKNOWN_CARD: return "unknown card";
    case DENY_NO_DOOR_ACCESS: return "no access to this door";
    case DENY_OUTSIDE_SCHEDULE: return "outside schedule";
    case DENY_TIME_NOT_SET: return "clock not set";
    case DENY_BAD_FRAME: return "bad Wiegand frame";
    default: return "?";
  }
}

static void logEvent(const Event &ev) {
  char when[48];
  if (ev.flags & EVENT_FLAG_TIME_VALID) {
    struct tm t;
    clockToLocal(ev.timestamp, t);
    snprintf(when, sizeof(when), "%02d.%02d.%04d %02d:%02d:%02d", t.tm_mday, t.tm_mon + 1, t.tm_year + 1900,
             t.tm_hour, t.tm_min, t.tm_sec);
  } else {
    strlcpy(when, "time not set", sizeof(when));
  }
  char door[10] = "-";
  if (ev.doorId != DOOR_NONE) {
    snprintf(door, sizeof(door), "door %u", ev.doorId + 1);
  }
  char detail[48] = "";
  if (ev.eventType == EVT_ACCESS_DENIED) {
    snprintf(detail, sizeof(detail), " (%s)", denyReasonName(ev.reason));
  } else if (ev.eventType == EVT_REMOTE_OPEN) {
    snprintf(detail, sizeof(detail), " (%s)", ev.reason == OPEN_BY_WEB ? "web interface" : "server");
  } else if (ev.eventType == EVT_CONTROLLER_START) {
    snprintf(detail, sizeof(detail), " (reset reason %u)", ev.reason);
  }
  static const uint8_t zeroUid[UID_LEN] = {0};
  char card[UID_LEN * 2 + 8] = "";
  if (memcmp(ev.uid, zeroUid, UID_LEN) != 0) {
    char hex[UID_LEN * 2 + 1];
    cardUidToHex(ev.uid, hex);
    snprintf(card, sizeof(card), " card %s", hex);
  }
  LOGI("event", "#%lu %s | %s | %s%s%s", (unsigned long)ev.id, when, door, eventTypeName(ev.eventType), detail,
       card);
}

static void checkpointIfDue() {
  if (!s_checkpointDirty || millis() - s_lastCheckpointMs < EVENT_LOG_CHECKPOINT_MS) {
    return;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  if (s_persistent && !writeHeader()) {
    switchToRam("header write failed");
  }
  s_checkpointDirty = false;
  s_lastCheckpointMs = millis();
  xSemaphoreGive(s_mutex);
}

void storageTask(void *) {
  esp_task_wdt_add(nullptr);
  Event ev;
  for (;;) {
    esp_task_wdt_reset();
    if (xQueueReceive(s_queue, &ev, pdMS_TO_TICKS(1000)) == pdTRUE) {
      appendEvent(ev);
      logEvent(ev);
      displayNotifyEvent(ev);
      if (g_networkTaskHandle != nullptr) {
        xTaskNotifyGive(g_networkTaskHandle);
      }
    }
    checkpointIfDue();
  }
}

size_t eventLogRead(uint32_t fromId, Event *out, size_t maxCount, uint32_t &nextId) {
  size_t n = 0;
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  uint32_t id = max(fromId, s_ackedId + 1);
  while (n < maxCount && id <= s_lastId) {
    if (s_persistent) {
      if (readRecord(id, out[n])) {
        n++;
      } else {
        LOGE("events", "record %lu unreadable, skipped", (unsigned long)id);
      }
    } else {
      out[n++] = s_ram[(id - 1) % EVENT_RAM_CAPACITY];
    }
    id++;
  }
  nextId = id;
  xSemaphoreGive(s_mutex);
  return n;
}

void eventLogAck(uint32_t epoch, uint32_t upToId) {
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  if (epoch == s_epoch && upToId > s_ackedId && upToId <= s_lastId) {
    s_ackedId = upToId;
    s_checkpointDirty = true;
  }
  xSemaphoreGive(s_mutex);
}

EventLogStats eventLogStats() {
  EventLogStats st;
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  st.epoch = s_epoch;
  st.lastId = s_lastId;
  st.ackedId = s_ackedId;
  st.lost = s_lost;
  st.dropped = s_dropped;
  st.persistent = s_persistent;
  xSemaphoreGive(s_mutex);
  return st;
}

size_t eventLogRecent(Event *out, size_t maxCount) {
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  size_t n = min(maxCount, s_recentCount);
  for (size_t i = 0; i < n; i++) {
    out[i] = s_recent[(s_recentHead + RECENT_EVENTS - 1 - i) % RECENT_EVENTS];
  }
  xSemaphoreGive(s_mutex);
  return n;
}
