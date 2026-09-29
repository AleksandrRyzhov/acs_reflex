#include "mqtt_link.h"

#include <ArduinoJson.h>
#include <ETH.h>
#include <NetworkClient.h>
#include <NetworkClientSecure.h>
#include <PubSubClient.h>
#include <SPI.h>
#include <esp_sntp.h>

#include "app_log.h"
#include "app_settings.h"
#include "card_db.h"
#include "doors.h"
#include "event_log.h"
#include "hw_config.h"
#include "oled_display.h"
#include "rtc_clock.h"
#include "system_control.h"

TaskHandle_t g_networkTaskHandle = nullptr;

static constexpr int32_t W5500_PHY_ADDR = 1;
// 10 MHz is plenty for MQTT and robust on jumper wires; 20 MHz is marginal there.
static constexpr uint8_t W5500_SPI_MHZ = 10;
static constexpr size_t MAX_CHUNK_CARDS = 200;
static constexpr uint32_t LINK_POLL_MS = 500;

static NetworkClient s_plainClient;
static NetworkClientSecure s_secureClient;
static PubSubClient s_mqtt;
static volatile NetState s_state = NET_NO_ETH;
static volatile bool s_ethStarted = false;

static char s_topicStatus[64];
static char s_topicEvents[64];
static char s_topicAck[64];
static char s_topicCmd[64];
static char s_topicReply[64];

static uint32_t s_sentUpTo = 0;
static uint32_t s_lastAcked = 0;
static uint32_t s_ackWaitSince = 0;
static uint32_t s_nextConnectMs = 0;
static uint32_t s_backoffMs = MQTT_RECONNECT_MIN_MS;
static uint32_t s_lastStatusMs = 0;
static bool s_statusRequested = false;
static bool s_rebootRequested = false;
static bool s_sntpStarted = false;

// Network-task-only buffers (kept static to spare the task stack).
static char s_payload[MQTT_BUFFER_SIZE];
static Card s_chunk[MAX_CHUNK_CARDS];
static Schedule s_scheduleBuf[MAX_SCHEDULE_ENTRIES];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

static bool mqttConfigured() {
  return g_settings.mqttHost[0] != '\0' && (!g_settings.mqttTls || g_mqttCaCert.length() > 0);
}

// Accepts up to 14 hex digits; shorter values are right-aligned ("7BB26E" = 0x7BB26E).
static bool parseUid(const char *hex, uint8_t uid[UID_LEN]) {
  if (hex == nullptr) {
    return false;
  }
  size_t len = strlen(hex);
  if (len == 0 || len > UID_LEN * 2) {
    return false;
  }
  uint64_t value = 0;
  for (size_t i = 0; i < len; i++) {
    char c = hex[i];
    uint8_t nibble;
    if (c >= '0' && c <= '9') {
      nibble = c - '0';
    } else if (c >= 'a' && c <= 'f') {
      nibble = c - 'a' + 10;
    } else if (c >= 'A' && c <= 'F') {
      nibble = c - 'A' + 10;
    } else {
      return false;
    }
    value = (value << 4) | nibble;
  }
  for (int i = UID_LEN - 1; i >= 0; i--) {
    uid[i] = value & 0xFF;
    value >>= 8;
  }
  return true;
}

// ["uid-hex", scheduleId, doorMask]
static bool parseCard(JsonArrayConst arr, Card &card) {
  if (arr.size() != 3 || !parseUid(arr[0].as<const char *>(), card.uid)) {
    return false;
  }
  int schedule = arr[1] | -1;
  int mask = arr[2] | -1;
  if (schedule < 0 || schedule > 127 || mask < 0 || mask > 0x0F) {
    return false;
  }
  card.scheduleId = schedule;
  card.accessMask = mask;
  return true;
}

static bool publishJson(const char *topic, JsonDocument &doc, bool retained) {
  size_t len = serializeJson(doc, s_payload, sizeof(s_payload));
  if (len == 0 || len >= sizeof(s_payload)) {
    LOGE("mqtt", "payload too large for %s", topic);
    return false;
  }
  return s_mqtt.publish(topic, reinterpret_cast<const uint8_t *>(s_payload), len, retained);
}

// ---------------------------------------------------------------------------
// Status and events
// ---------------------------------------------------------------------------

static void publishStatus() {
  EventLogStats ev = eventLogStats();
  CardDbInfo db = cardDbInfo();
  DoorStatus doors[DOOR_COUNT];
  doorsSnapshot(doors);

  JsonDocument doc;
  doc["online"] = true;
  doc["fw"] = FW_VERSION;
  doc["ip"] = ETH.localIP().toString();
  doc["mac"] = ETH.macAddress();
  doc["uptime"] = millis() / 1000;
  doc["time"] = static_cast<uint32_t>(time(nullptr));
  doc["timeValid"] = clockTimeValid();
  doc["rtc"] = clockRtcPresent();
  doc["epoch"] = ev.epoch;
  doc["lastId"] = ev.lastId;
  doc["acked"] = ev.ackedId;
  doc["pending"] = ev.lastId - ev.ackedId;
  doc["lost"] = ev.lost;
  doc["dropped"] = ev.dropped;
  doc["sd"] = ev.persistent;
  doc["cards"] = db.cardCount;
  doc["cardsVersion"] = db.cardVersion;
  doc["schedules"] = db.scheduleCount;
  doc["schedulesVersion"] = db.scheduleVersion;
  JsonObject modules = doc["modules"].to<JsonObject>();
  modules["rtc"] = clockRtcPresent();
  modules["inputs"] = doorsInputsOk();
  modules["relays"] = doorsRelaysOk();
  modules["display"] = displayPresent();
  modules["sd"] = ev.persistent;
  doc["heap"] = ESP.getFreeHeap();
  JsonArray arr = doc["doors"].to<JsonArray>();
  for (int i = 0; i < DOOR_COUNT; i++) {
    JsonObject d = arr.add<JsonObject>();
    d["open"] = doors[i].open;
    d["unlocked"] = doors[i].unlocked;
    d["alarm"] = doors[i].alarm;
  }
  publishJson(s_topicStatus, doc, true);
  s_lastStatusMs = millis();
}

// Sends one batch if there is something to send. Returns true if a batch went out.
static bool sendPendingEvents(uint32_t now) {
  EventLogStats st = eventLogStats();
  if (s_sentUpTo < st.ackedId) {
    s_sentUpTo = st.ackedId;
  }
  if (st.ackedId != s_lastAcked) {
    s_lastAcked = st.ackedId;
    s_ackWaitSince = now;
  }
  if (s_sentUpTo > st.ackedId && now - s_ackWaitSince > MQTT_ACK_TIMEOUT_MS) {
    LOGW("mqtt", "no ack for %lu events, resending", (unsigned long)(s_sentUpTo - st.ackedId));
    s_sentUpTo = st.ackedId;
    s_ackWaitSince = now;
  }

  uint32_t backlog = st.lastId - s_sentUpTo;
  s_state = backlog > MQTT_BATCH_SIZE ? NET_SYNCING : NET_ONLINE;
  if (backlog == 0 || s_sentUpTo - st.ackedId >= MQTT_MAX_INFLIGHT) {
    return false;
  }

  Event batch[MQTT_BATCH_SIZE];
  uint32_t nextId = 0;
  size_t n = eventLogRead(s_sentUpTo + 1, batch, MQTT_BATCH_SIZE, nextId);
  uint32_t upTo = nextId - 1;
  if (upTo <= s_sentUpTo) {
    return false;
  }

  JsonDocument doc;
  doc["epoch"] = st.epoch;
  // The server acknowledges exactly this value: it also covers records that were
  // unreadable and skipped, otherwise the acknowledgement would never move past them.
  doc["upTo"] = upTo;
  JsonArray events = doc["events"].to<JsonArray>();
  for (size_t i = 0; i < n; i++) {
    const Event &e = batch[i];
    JsonObject o = events.add<JsonObject>();
    o["id"] = e.id;
    o["ts"] = e.timestamp;
    o["tv"] = (e.flags & EVENT_FLAG_TIME_VALID) != 0;
    o["door"] = e.doorId == DOOR_NONE ? 0 : e.doorId + 1;
    o["type"] = e.eventType;
    o["reason"] = e.reason;
    static const uint8_t zeroUid[UID_LEN] = {0};
    if (memcmp(e.uid, zeroUid, UID_LEN) != 0) {
      char hex[UID_LEN * 2 + 1];
      cardUidToHex(e.uid, hex);
      o["card"] = hex;
    }
  }
  if (!publishJson(s_topicEvents, doc, false)) {
    return false;
  }
  if (s_sentUpTo == st.ackedId) {
    s_ackWaitSince = now;
  }
  s_sentUpTo = upTo;
  return true;
}

// ---------------------------------------------------------------------------
// Incoming messages
// ---------------------------------------------------------------------------

static bool handleCommand(const char *cmd, JsonDocument &doc, JsonDocument &reply, String &err) {
  if (strcmp(cmd, "open") == 0) {
    int door = doc["door"] | 0;
    if (door < 1 || door > DOOR_COUNT) {
      err = "door must be 1.." + String(DOOR_COUNT);
      return false;
    }
    doorsUnlock(door - 1);
    eventEmit(EVT_REMOTE_OPEN, door - 1, nullptr, OPEN_BY_SERVER);
    return true;
  }
  if (strcmp(cmd, "time") == 0) {
    uint32_t ts = doc["ts"] | 0;
    if (ts < MIN_VALID_EPOCH) {
      err = "invalid ts";
      return false;
    }
    clockSetTime(ts);
    return true;
  }
  if (strcmp(cmd, "cards_begin") == 0) {
    return cardSyncBegin(doc["version"] | 0, doc["count"] | 0, err);
  }
  if (strcmp(cmd, "cards_chunk") == 0) {
    JsonArrayConst cards = doc["cards"];
    if (cards.size() > MAX_CHUNK_CARDS) {
      err = "chunk too large, max " + String(MAX_CHUNK_CARDS);
      return false;
    }
    size_t n = 0;
    for (JsonArrayConst item : cards) {
      if (!parseCard(item, s_chunk[n])) {
        err = "invalid card at index " + String(n);
        return false;
      }
      n++;
    }
    return cardSyncChunk(doc["seq"] | 0, s_chunk, n, err);
  }
  if (strcmp(cmd, "cards_commit") == 0) {
    bool ok = cardSyncCommit(doc["version"] | 0, err);
    reply["cards"] = cardDbInfo().cardCount;
    return ok;
  }
  if (strcmp(cmd, "card_set") == 0) {
    Card card;
    if (!parseCard(doc["card"], card)) {
      err = "invalid card";
      return false;
    }
    return cardUpsert(card, doc["version"] | 0, err);
  }
  if (strcmp(cmd, "card_delete") == 0) {
    uint8_t uid[UID_LEN];
    if (!parseUid(doc["card"].as<const char *>(), uid)) {
      err = "invalid card";
      return false;
    }
    return cardDelete(uid, doc["version"] | 0, err);
  }
  if (strcmp(cmd, "schedules") == 0) {
    JsonArrayConst items = doc["items"];
    if (items.size() > MAX_SCHEDULE_ENTRIES) {
      err = "too many schedule entries";
      return false;
    }
    size_t n = 0;
    for (JsonArrayConst item : items) {
      int id = item[0] | -1;
      int days = item[1] | -1;
      int start = item[2] | -1;
      int end = item[3] | -1;
      if (item.size() != 4 || id < 0 || id > 255 || days < 0 || days > 255 || start < 0 || start > 0xFFFF ||
          end < 0 || end > 0xFFFF) {
        err = "invalid schedule entry " + String(n);
        return false;
      }
      s_scheduleBuf[n++] = {static_cast<uint8_t>(id), static_cast<uint8_t>(days), static_cast<uint16_t>(start),
                            static_cast<uint16_t>(end)};
    }
    return schedulesReplace(doc["version"] | 0, s_scheduleBuf, n, err);
  }
  if (strcmp(cmd, "status") == 0) {
    s_statusRequested = true;
    return true;
  }
  if (strcmp(cmd, "reboot") == 0) {
    s_rebootRequested = true;
    return true;
  }
  err = "unknown command";
  return false;
}

static void onMessage(char *topic, uint8_t *payload, unsigned int length) {
  JsonDocument doc;
  // const char* input makes ArduinoJson copy strings: the MQTT buffer is reused by publish().
  DeserializationError jsonErr = deserializeJson(doc, reinterpret_cast<const char *>(payload), length);

  if (strcmp(topic, s_topicAck) == 0) {
    if (!jsonErr) {
      eventLogAck(doc["epoch"] | 0, doc["upTo"] | 0);
    }
    return;
  }
  if (strcmp(topic, s_topicCmd) != 0) {
    return;
  }

  JsonDocument reply;
  String err;
  bool ok = false;
  const char *cmd = doc["cmd"] | "";
  if (jsonErr) {
    err = String("bad json: ") + jsonErr.c_str();
  } else {
    reply["reqId"] = doc["reqId"];
    ok = handleCommand(cmd, doc, reply, err);
  }
  reply["cmd"] = cmd;
  reply["ok"] = ok;
  if (!ok) {
    reply["error"] = err;
    LOGW("mqtt", "command '%s' failed: %s", cmd, err.c_str());
  }
  publishJson(s_topicReply, reply, false);
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

static bool mqttConnect() {
  Client *client = &s_plainClient;
  if (g_settings.mqttTls) {
    s_secureClient.setCACert(g_mqttCaCert.c_str());
    s_secureClient.setHandshakeTimeout(10);
    client = &s_secureClient;
  }
  s_mqtt.setClient(*client);
  s_mqtt.setServer(g_settings.mqttHost, g_settings.mqttPort);
  s_mqtt.setBufferSize(MQTT_BUFFER_SIZE);
  s_mqtt.setKeepAlive(MQTT_KEEPALIVE_S);
  s_mqtt.setSocketTimeout(MQTT_SOCKET_TIMEOUT_S);
  s_mqtt.setCallback(onMessage);

  const char *user = g_settings.mqttUser[0] ? g_settings.mqttUser : nullptr;
  const char *pass = g_settings.mqttPass[0] ? g_settings.mqttPass : nullptr;
  // Clean session: a remote "open" sent while the controller was offline must never be
  // executed later. The server resends the database after seeing us online anyway.
  bool ok = s_mqtt.connect(g_settings.controllerId, user, pass, s_topicStatus, 1, true, "{\"online\":false}", true);
  if (!ok) {
    LOGW("mqtt", "connect to %s:%u failed, state %d", g_settings.mqttHost, g_settings.mqttPort, s_mqtt.state());
    return false;
  }
  ok = s_mqtt.subscribe(s_topicCmd, 1) && s_mqtt.subscribe(s_topicAck, 1);
  if (!ok) {
    LOGE("mqtt", "subscribe failed");
    s_mqtt.disconnect();
    return false;
  }
  LOGI("mqtt", "connected to %s:%u", g_settings.mqttHost, g_settings.mqttPort);
  // Everything that was in flight before the reconnect is sent again.
  EventLogStats st = eventLogStats();
  s_sentUpTo = st.ackedId;
  s_lastAcked = st.ackedId;
  s_ackWaitSince = millis();
  publishStatus();
  return true;
}

static void onNtpSync(struct timeval *) { clockOnNtpSync(); }

static void startNtpOnce() {
  if (s_sntpStarted || g_settings.ntpServer[0] == '\0') {
    return;
  }
  s_sntpStarted = true;
  sntp_set_time_sync_notification_cb(onNtpSync);
  configTime(0, 0, g_settings.ntpServer);
  LOGI("net", "NTP: %s", g_settings.ntpServer);
}

static void buildTopics() {
  const char *id = g_settings.controllerId;
  snprintf(s_topicStatus, sizeof(s_topicStatus), "reflex/%s/status", id);
  snprintf(s_topicEvents, sizeof(s_topicEvents), "reflex/%s/events", id);
  snprintf(s_topicAck, sizeof(s_topicAck), "reflex/%s/ack", id);
  snprintf(s_topicCmd, sizeof(s_topicCmd), "reflex/%s/cmd", id);
  snprintf(s_topicReply, sizeof(s_topicReply), "reflex/%s/reply", id);
}

static const char *stateName(NetState st) {
  switch (st) {
    case NET_NO_ETH: return "no W5500";
    case NET_NO_LINK: return "no link (cable)";
    case NET_NO_IP: return "link up, no IP";
    case NET_NOT_CONFIGURED: return "no MQTT server configured";
    case NET_CONNECTING: return "connecting to MQTT";
    case NET_ONLINE: return "online";
    case NET_SYNCING: return "online, sending backlog";
    default: return "?";
  }
}

// Runs in the Arduino network event task.
static void onEthEvent(arduino_event_id_t event, arduino_event_info_t) {
  switch (event) {
    case ARDUINO_EVENT_ETH_CONNECTED:
      LOGI("net", "link up: %u Mbit/s, %s duplex", ETH.linkSpeed(), ETH.fullDuplex() ? "full" : "half");
      break;
    case ARDUINO_EVENT_ETH_DISCONNECTED:
      LOGW("net", "link down");
      break;
    case ARDUINO_EVENT_ETH_GOT_IP:
      LOGI("net", "interface up: %s", ETH.localIP().toString().c_str());
      break;
    default:
      break;
  }
}

static bool ethStart() {
  static bool eventsRegistered = false;
  if (!eventsRegistered) {
    Network.onEvent(onEthEvent);
    eventsRegistered = true;
  }
  // ETH.begin() tries to install the GPIO ISR service that wiegandInit() already installed
  // (on purpose, with the IRAM flag); the resulting error line is expected, so hide it.
  esp_log_level_t gpioLevel = esp_log_level_get("gpio");
  esp_log_level_set("gpio", ESP_LOG_NONE);
  bool started = ETH.begin(ETH_PHY_W5500, W5500_PHY_ADDR, PIN_CS_W5500, PIN_W5500_INT, PIN_W5500_RST, SPI, W5500_SPI_MHZ);
  esp_log_level_set("gpio", gpioLevel);
  if (!started) {
    ETH.end();
    return false;
  }
  ETH.setHostname(g_settings.controllerId);
  // Static addressing only.
  if (!ETH.config(g_settings.ip, g_settings.gateway, g_settings.subnet, g_settings.dns)) {
    LOGE("net", "static IP config failed");
  }
  LOGI("net", "W5500 started, MAC %s, IP %s", ETH.macAddress().c_str(), g_settings.ip.toString().c_str());
  return true;
}

void networkInit() { buildTopics(); }

void networkTask(void *) {
  NetState lastLogged = NET_NO_ETH;
  uint32_t lastEthAttempt = 0;
  bool ethReportedMissing = false;
  for (;;) {
    systemHeartbeatNetwork();
    uint32_t now = millis();
    cardDbPersistIfDirty(now);
    cardSyncAbortIfStale(now);

    if (s_state != lastLogged) {
      LOGI("net", "%s -> %s", stateName(lastLogged), stateName(s_state));
      lastLogged = s_state;
    }

    if (!s_ethStarted) {
      s_state = NET_NO_ETH;
      if (lastEthAttempt == 0 || now - lastEthAttempt >= ETH_RETRY_MS) {
        lastEthAttempt = now;
        s_ethStarted = ethStart();
        if (!s_ethStarted && !ethReportedMissing) {
          LOGE("net", "W5500 not found, retrying every %lu s", (unsigned long)(ETH_RETRY_MS / 1000));
          ethReportedMissing = true;
        }
      }
      vTaskDelay(pdMS_TO_TICKS(LINK_POLL_MS));
      continue;
    }

    if (!ETH.linkUp() || !ETH.hasIP()) {
      s_state = ETH.linkUp() ? NET_NO_IP : NET_NO_LINK;
      if (s_mqtt.connected()) {
        s_mqtt.disconnect();
      }
      vTaskDelay(pdMS_TO_TICKS(LINK_POLL_MS));
      continue;
    }
    startNtpOnce();

    if (!mqttConfigured()) {
      s_state = NET_NOT_CONFIGURED;
      vTaskDelay(pdMS_TO_TICKS(LINK_POLL_MS));
      continue;
    }

    if (!s_mqtt.connected()) {
      s_state = NET_CONNECTING;
      if (static_cast<int32_t>(now - s_nextConnectMs) >= 0) {
        if (mqttConnect()) {
          s_backoffMs = MQTT_RECONNECT_MIN_MS;
        } else {
          s_nextConnectMs = millis() + s_backoffMs;
          s_backoffMs = min(s_backoffMs * 2, MQTT_RECONNECT_MAX_MS);
        }
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }

    s_mqtt.loop();
    if (s_rebootRequested) {
      s_mqtt.disconnect();
      systemRestart("requested by server");
    }
    if (s_statusRequested || now - s_lastStatusMs >= MQTT_STATUS_PERIOD_MS) {
      s_statusRequested = false;
      publishStatus();
    }
    if (sendPendingEvents(now)) {
      // Paced batches: do not flood the TCP window while draining a backlog.
      vTaskDelay(pdMS_TO_TICKS(MQTT_BATCH_PAUSE_MS));
    } else {
      // Woken early by the storage task when a new event is stored.
      ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(20));
    }
  }
}

NetState networkState() { return s_state; }

bool networkServerOnline() { return s_state == NET_ONLINE || s_state == NET_SYNCING; }

