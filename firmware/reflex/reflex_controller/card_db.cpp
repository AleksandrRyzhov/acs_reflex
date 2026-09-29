#include "card_db.h"

#include <LittleFS.h>

#include "app_log.h"
#include "crc32_util.h"
#include "rtc_clock.h"

static constexpr const char *CARDS_PATH = "/cards.bin";
static constexpr const char *SCHEDULES_PATH = "/sched.bin";
static constexpr uint32_t CARDS_MAGIC = 0x31445243;      // "CRD1"
static constexpr uint32_t SCHEDULES_MAGIC = 0x31484353;  // "SCH1"

struct __attribute__((packed)) DbHeader {
  uint32_t magic;
  uint32_t version;
  uint32_t count;
  uint32_t crc;  // over the records
};

static SemaphoreHandle_t s_mutex = nullptr;

static Card s_cards[MAX_CARDS];
static uint32_t s_cardCount = 0;
static uint32_t s_cardVersion = 0;

static Schedule s_schedules[MAX_SCHEDULE_ENTRIES];
static uint32_t s_scheduleCount = 0;
static uint32_t s_scheduleVersion = 0;

static bool s_cardsDirty = false;
static uint32_t s_cardsDirtySince = 0;

static Card *s_syncBuf = nullptr;
static uint32_t s_syncExpected = 0;
static uint32_t s_syncFilled = 0;
static uint32_t s_syncNextSeq = 0;
static uint32_t s_syncVersion = 0;
static uint32_t s_syncLastMs = 0;

static int compareCards(const void *a, const void *b) {
  return memcmp(static_cast<const Card *>(a)->uid, static_cast<const Card *>(b)->uid, UID_LEN);
}

// Index of the card, or the insertion point encoded as -(pos + 1). Caller holds s_mutex.
static int32_t findCard(const uint8_t uid[UID_LEN]) {
  int32_t lo = 0;
  int32_t hi = static_cast<int32_t>(s_cardCount) - 1;
  while (lo <= hi) {
    int32_t mid = (lo + hi) / 2;
    int cmp = memcmp(s_cards[mid].uid, uid, UID_LEN);
    if (cmp == 0) {
      return mid;
    }
    if (cmp < 0) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return -(lo + 1);
}

void cardUidToHex(const uint8_t uid[UID_LEN], char out[UID_LEN * 2 + 1]) {
  for (size_t i = 0; i < UID_LEN; i++) {
    sprintf(out + i * 2, "%02X", uid[i]);
  }
}

static bool validCard(const Card &c) { return c.scheduleId <= 127 && (c.accessMask & 0xF0) == 0; }

static bool validSchedule(const Schedule &s) {
  return s.id >= 1 && s.id <= 127 && (s.daysOfWeek & 0x80) == 0 && s.startTime < 1440 && s.endTime < 1440;
}

// --- Files ------------------------------------------------------------------------------

static bool writeDbFile(const char *path, uint32_t magic, uint32_t version, const void *data, uint32_t count,
                        size_t recordSize) {
  DbHeader h = {magic, version, count, crc32Of(data, count * recordSize)};
  String tmp = String(path) + ".tmp";
  File f = LittleFS.open(tmp, FILE_WRITE);
  if (!f) {
    return false;
  }
  bool ok = f.write(reinterpret_cast<const uint8_t *>(&h), sizeof(h)) == sizeof(h) &&
            f.write(static_cast<const uint8_t *>(data), count * recordSize) == count * recordSize;
  f.close();
  if (!ok) {
    LittleFS.remove(tmp);
    return false;
  }
  // Rename replaces the old file atomically: after a power cut we have either the old or
  // the new database, never a half-written one.
  if (!LittleFS.rename(tmp, path)) {
    LittleFS.remove(path);
    ok = LittleFS.rename(tmp, path);
  }
  return ok;
}

static bool readDbFile(const char *path, uint32_t magic, void *data, uint32_t maxCount, size_t recordSize,
                       uint32_t &count, uint32_t &version) {
  File f = LittleFS.open(path, FILE_READ);
  if (!f) {
    return false;
  }
  DbHeader h;
  bool ok = f.read(reinterpret_cast<uint8_t *>(&h), sizeof(h)) == sizeof(h) && h.magic == magic &&
            h.count <= maxCount &&
            f.read(static_cast<uint8_t *>(data), h.count * recordSize) == h.count * recordSize &&
            crc32Of(data, h.count * recordSize) == h.crc;
  f.close();
  if (ok) {
    count = h.count;
    version = h.version;
  }
  return ok;
}

// --- Init and lookup ---------------------------------------------------------------------

bool cardDbInit() {
  s_mutex = xSemaphoreCreateMutex();
  if (!LittleFS.begin(true, "/littlefs", 5, "spiffs")) {
    LOGE("cards", "LittleFS mount failed: no cards, all doors deny");
    return false;
  }
  if (!readDbFile(CARDS_PATH, CARDS_MAGIC, s_cards, MAX_CARDS, sizeof(Card), s_cardCount, s_cardVersion)) {
    s_cardCount = 0;
    s_cardVersion = 0;
    LOGW("cards", "no card database yet");
  } else {
    // Guard against a file written by another build: lookup relies on sorted unique uids.
    qsort(s_cards, s_cardCount, sizeof(Card), compareCards);
  }
  if (!readDbFile(SCHEDULES_PATH, SCHEDULES_MAGIC, s_schedules, MAX_SCHEDULE_ENTRIES, sizeof(Schedule),
                  s_scheduleCount, s_scheduleVersion)) {
    s_scheduleCount = 0;
    s_scheduleVersion = 0;
  }
  LOGI("cards", "cards=%lu (v%lu) schedule entries=%lu (v%lu)", (unsigned long)s_cardCount,
       (unsigned long)s_cardVersion, (unsigned long)s_scheduleCount, (unsigned long)s_scheduleVersion);
  return true;
}

// Caller holds s_mutex.
static bool scheduleAllows(uint8_t id, const struct tm &local) {
  uint8_t dow = (local.tm_wday + 6) % 7;  // Monday = 0
  uint8_t prevDow = (dow + 6) % 7;
  uint16_t minute = local.tm_hour * 60 + local.tm_min;
  for (uint32_t i = 0; i < s_scheduleCount; i++) {
    const Schedule &s = s_schedules[i];
    if (s.id != id) {
      continue;
    }
    bool today = s.daysOfWeek & (1 << dow);
    if (s.startTime < s.endTime) {
      if (today && minute >= s.startTime && minute < s.endTime) {
        return true;
      }
    } else if (s.startTime == s.endTime) {
      if (today) {
        return true;  // whole day
      }
    } else {
      // Crosses midnight: the part after midnight belongs to the previous day.
      if (today && minute >= s.startTime) {
        return true;
      }
      if ((s.daysOfWeek & (1 << prevDow)) && minute < s.endTime) {
        return true;
      }
    }
  }
  return false;
}

DenyReason cardDbCheck(const uint8_t uid[UID_LEN], uint8_t door, bool timeValid, time_t nowUtc) {
  struct tm local;
  clockToLocal(nowUtc, local);
  DenyReason result;
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  int32_t idx = findCard(uid);
  if (idx < 0) {
    result = DENY_UNKNOWN_CARD;
  } else if (!(s_cards[idx].accessMask & (1 << door))) {
    result = DENY_NO_DOOR_ACCESS;
  } else if (s_cards[idx].scheduleId == SCHEDULE_ALWAYS) {
    result = DENY_NONE;
  } else if (!timeValid) {
    result = DENY_TIME_NOT_SET;
  } else {
    result = scheduleAllows(s_cards[idx].scheduleId, local) ? DENY_NONE : DENY_OUTSIDE_SCHEDULE;
  }
  xSemaphoreGive(s_mutex);
  return result;
}

CardDbInfo cardDbInfo() {
  CardDbInfo info;
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  info.cardCount = s_cardCount;
  info.cardVersion = s_cardVersion;
  info.scheduleCount = s_scheduleCount;
  info.scheduleVersion = s_scheduleVersion;
  info.syncInProgress = s_syncBuf != nullptr;
  xSemaphoreGive(s_mutex);
  return info;
}

// --- Full sync ---------------------------------------------------------------------------

static void syncAbort() {
  free(s_syncBuf);
  s_syncBuf = nullptr;
  s_syncExpected = 0;
  s_syncFilled = 0;
}

bool cardSyncBegin(uint32_t version, uint32_t count, String &err) {
  syncAbort();
  if (count > MAX_CARDS) {
    err = "too many cards, max " + String(MAX_CARDS);
    return false;
  }
  s_syncBuf = static_cast<Card *>(malloc(max<uint32_t>(count, 1) * sizeof(Card)));
  if (s_syncBuf == nullptr) {
    err = "out of memory";
    return false;
  }
  s_syncExpected = count;
  s_syncVersion = version;
  s_syncNextSeq = 0;
  s_syncLastMs = millis();
  LOGI("cards", "sync started: v%lu, %lu cards", (unsigned long)version, (unsigned long)count);
  return true;
}

bool cardSyncChunk(uint32_t seq, const Card *cards, size_t n, String &err) {
  if (s_syncBuf == nullptr) {
    err = "no sync in progress";
    return false;
  }
  if (seq != s_syncNextSeq) {
    err = "expected seq " + String(s_syncNextSeq);
    syncAbort();
    return false;
  }
  if (s_syncFilled + n > s_syncExpected) {
    err = "more cards than announced";
    syncAbort();
    return false;
  }
  for (size_t i = 0; i < n; i++) {
    if (!validCard(cards[i])) {
      err = "invalid card in chunk";
      syncAbort();
      return false;
    }
  }
  memcpy(&s_syncBuf[s_syncFilled], cards, n * sizeof(Card));
  s_syncFilled += n;
  s_syncNextSeq++;
  s_syncLastMs = millis();
  return true;
}

bool cardSyncCommit(uint32_t version, String &err) {
  if (s_syncBuf == nullptr) {
    err = "no sync in progress";
    return false;
  }
  if (version != s_syncVersion || s_syncFilled != s_syncExpected) {
    err = "incomplete: got " + String(s_syncFilled) + " of " + String(s_syncExpected);
    syncAbort();
    return false;
  }
  qsort(s_syncBuf, s_syncFilled, sizeof(Card), compareCards);
  for (uint32_t i = 1; i < s_syncFilled; i++) {
    if (memcmp(s_syncBuf[i - 1].uid, s_syncBuf[i].uid, UID_LEN) == 0) {
      err = "duplicate card uid";
      syncAbort();
      return false;
    }
  }
  // Persist first: the RAM copy changes only if the new database survives a reboot.
  if (!writeDbFile(CARDS_PATH, CARDS_MAGIC, version, s_syncBuf, s_syncFilled, sizeof(Card))) {
    err = "flash write failed";
    syncAbort();
    return false;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  memcpy(s_cards, s_syncBuf, s_syncFilled * sizeof(Card));
  s_cardCount = s_syncFilled;
  s_cardVersion = version;
  s_cardsDirty = false;
  xSemaphoreGive(s_mutex);
  LOGI("cards", "sync committed: v%lu, %lu cards", (unsigned long)version, (unsigned long)s_syncFilled);
  syncAbort();
  return true;
}

void cardSyncAbortIfStale(uint32_t nowMs) {
  if (s_syncBuf != nullptr && nowMs - s_syncLastMs > CARD_SYNC_STALE_MS) {
    LOGW("cards", "sync abandoned by server, discarded");
    syncAbort();
  }
}

// --- Single-card changes -----------------------------------------------------------------

static void markDirty(uint32_t version) {
  if (version != 0) {
    s_cardVersion = version;
  }
  s_cardsDirty = true;
  s_cardsDirtySince = millis();
}

bool cardUpsert(const Card &card, uint32_t version, String &err) {
  if (!validCard(card)) {
    err = "invalid card";
    return false;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  int32_t idx = findCard(card.uid);
  bool ok = true;
  if (idx >= 0) {
    s_cards[idx] = card;
  } else if (s_cardCount >= MAX_CARDS) {
    ok = false;
    err = "card database full";
  } else {
    int32_t pos = -idx - 1;
    memmove(&s_cards[pos + 1], &s_cards[pos], (s_cardCount - pos) * sizeof(Card));
    s_cards[pos] = card;
    s_cardCount++;
  }
  if (ok) {
    markDirty(version);
  }
  xSemaphoreGive(s_mutex);
  return ok;
}

bool cardDelete(const uint8_t uid[UID_LEN], uint32_t version, String &err) {
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  int32_t idx = findCard(uid);
  if (idx >= 0) {
    memmove(&s_cards[idx], &s_cards[idx + 1], (s_cardCount - idx - 1) * sizeof(Card));
    s_cardCount--;
  }
  // Deleting a missing card is not an error: the goal (card has no access) is reached.
  markDirty(version);
  xSemaphoreGive(s_mutex);
  return true;
}

void cardDbPersistIfDirty(uint32_t nowMs) {
  if (!s_cardsDirty || nowMs - s_cardsDirtySince < CARD_PERSIST_DELAY_MS) {
    return;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  uint32_t count = s_cardCount;
  uint32_t version = s_cardVersion;
  Card *copy = static_cast<Card *>(malloc(max<uint32_t>(count, 1) * sizeof(Card)));
  if (copy != nullptr) {
    memcpy(copy, s_cards, count * sizeof(Card));
    s_cardsDirty = false;
  }
  xSemaphoreGive(s_mutex);
  if (copy == nullptr) {
    return;
  }
  if (!writeDbFile(CARDS_PATH, CARDS_MAGIC, version, copy, count, sizeof(Card))) {
    LOGE("cards", "flash write failed, will retry");
    xSemaphoreTake(s_mutex, portMAX_DELAY);
    s_cardsDirty = true;
    s_cardsDirtySince = nowMs;
    xSemaphoreGive(s_mutex);
  }
  free(copy);
}

// --- Schedules ---------------------------------------------------------------------------

bool schedulesReplace(uint32_t version, const Schedule *items, size_t n, String &err) {
  if (n > MAX_SCHEDULE_ENTRIES) {
    err = "too many schedule entries, max " + String(MAX_SCHEDULE_ENTRIES);
    return false;
  }
  for (size_t i = 0; i < n; i++) {
    if (!validSchedule(items[i])) {
      err = "invalid schedule entry " + String(i);
      return false;
    }
  }
  if (!writeDbFile(SCHEDULES_PATH, SCHEDULES_MAGIC, version, items, n, sizeof(Schedule))) {
    err = "flash write failed";
    return false;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  memcpy(s_schedules, items, n * sizeof(Schedule));
  s_scheduleCount = n;
  s_scheduleVersion = version;
  xSemaphoreGive(s_mutex);
  LOGI("cards", "schedules replaced: v%lu, %u entries", (unsigned long)version, (unsigned)n);
  return true;
}
