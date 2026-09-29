#include "web_ui.h"

#include <ArduinoJson.h>
#include <WebServer.h>
#include <mbedtls/base64.h>

#include "app_log.h"
#include "app_settings.h"
#include "card_db.h"
#include "doors.h"
#include "event_log.h"
#include "hw_config.h"
#include "mqtt_link.h"
#include "oled_display.h"
#include "rtc_clock.h"
#include "system_control.h"
#include "web_page.h"

static constexpr const char *ADMIN_USER = "admin";
static constexpr const char *REALM = "Reflex";
static constexpr size_t MAX_BODY = 6144;

static WebServer s_server(WEB_PORT);
static bool s_running = false;
static uint8_t s_authFailures = 0;
static uint32_t s_lockoutUntil = 0;
static bool s_restartRequested = false;

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

static void sendJson(int code, JsonDocument &doc) {
  String body;
  serializeJson(doc, body);
  s_server.sendHeader("Cache-Control", "no-store");
  s_server.send(code, "application/json; charset=utf-8", body);
}

static void sendError(int code, const String &message) {
  JsonDocument doc;
  doc["ok"] = false;
  doc["error"] = message;
  sendJson(code, doc);
}

static void sendOk() {
  JsonDocument doc;
  doc["ok"] = true;
  sendJson(200, doc);
}

static bool checkCredentials(const String &header) {
  if (!header.startsWith("Basic ")) {
    return false;
  }
  String encoded = header.substring(6);
  encoded.trim();
  unsigned char decoded[128];
  size_t len = 0;
  if (mbedtls_base64_decode(decoded, sizeof(decoded) - 1, &len, reinterpret_cast<const unsigned char *>(encoded.c_str()),
                            encoded.length()) != 0) {
    return false;
  }
  decoded[len] = '\0';
  char *colon = strchr(reinterpret_cast<char *>(decoded), ':');
  if (colon == nullptr) {
    return false;
  }
  *colon = '\0';
  bool ok = strcmp(reinterpret_cast<char *>(decoded), ADMIN_USER) == 0 && settingsCheckAdminPassword(colon + 1);
  memset(decoded, 0, sizeof(decoded));
  return ok;
}

static bool authorize() {
  uint32_t now = millis();
  if (s_lockoutUntil != 0 && static_cast<int32_t>(now - s_lockoutUntil) < 0) {
    sendError(429, "Слишком много неверных попыток входа. Подождите минуту.");
    return false;
  }
  String header = s_server.header("Authorization");
  if (header.length() > 0 && checkCredentials(header)) {
    s_authFailures = 0;
    s_lockoutUntil = 0;
    return true;
  }
  // A request without credentials is the browser asking for them, not a failed attempt.
  if (header.length() > 0 && ++s_authFailures >= WEB_AUTH_MAX_FAILURES) {
    s_authFailures = 0;
    s_lockoutUntil = now + WEB_AUTH_LOCKOUT_MS;
    LOGW("web", "too many failed logins from %s, locked for %lu s", s_server.client().remoteIP().toString().c_str(),
         (unsigned long)(WEB_AUTH_LOCKOUT_MS / 1000));
  }
  s_server.requestAuthentication(BASIC_AUTH, REALM, "Нужен пароль администратора");
  return false;
}

// Changes are accepted only as application/json: a cross-site page cannot send that
// without a CORS preflight, which this server never allows, so the browser's saved
// credentials cannot be abused from another site.
static bool parseJsonBody(JsonDocument &doc) {
  String type = s_server.header("Content-Type");
  if (!type.startsWith("application/json")) {
    sendError(415, "Ожидается application/json");
    return false;
  }
  const String &body = s_server.arg("plain");
  if (body.length() > MAX_BODY) {
    sendError(413, "Слишком большой запрос");
    return false;
  }
  if (deserializeJson(doc, body)) {
    sendError(400, "Некорректный JSON");
    return false;
  }
  return true;
}

static bool readIp(JsonVariantConst v, IPAddress &out, bool allowEmpty) {
  const char *s = v | "";
  if (s[0] == '\0') {
    if (!allowEmpty) {
      return false;
    }
    out = IPAddress(0, 0, 0, 0);
    return true;
  }
  return out.fromString(s);
}

static void readStr(JsonVariantConst v, char *dst, size_t size) {
  if (!v.isNull()) {
    strlcpy(dst, v | "", size);
  }
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

static void handlePage() {
  if (!authorize()) {
    return;
  }
  s_server.sendHeader("Cache-Control", "no-store");
  s_server.sendHeader("X-Frame-Options", "DENY");
  s_server.sendHeader("X-Content-Type-Options", "nosniff");
  s_server.send_P(200, "text/html; charset=utf-8", WEB_PAGE);
}

static void handleStatus() {
  if (!authorize()) {
    return;
  }
  EventLogStats ev = eventLogStats();
  CardDbInfo db = cardDbInfo();
  DoorStatus doors[DOOR_COUNT];
  doorsSnapshot(doors);

  JsonDocument doc;
  doc["id"] = g_settings.controllerId;
  doc["fw"] = FW_VERSION;
  doc["uptime"] = millis() / 1000;
  doc["time"] = static_cast<uint32_t>(time(nullptr));
  doc["timeValid"] = clockTimeValid();
  doc["tz"] = g_settings.tzOffsetMin;
  doc["net"] = static_cast<int>(networkState());
  doc["factoryPassword"] = settingsAdminPasswordIsFactory();
  doc["heap"] = ESP.getFreeHeap();

  JsonObject modules = doc["modules"].to<JsonObject>();
  modules["rtc"] = clockRtcPresent();
  modules["inputs"] = doorsInputsOk();
  modules["relays"] = doorsRelaysOk();
  modules["display"] = displayPresent();
  modules["sd"] = ev.persistent;

  JsonObject log = doc["log"].to<JsonObject>();
  log["pending"] = ev.lastId - ev.ackedId;
  log["lastId"] = ev.lastId;
  log["lost"] = ev.lost;
  log["dropped"] = ev.dropped;

  doc["cards"] = db.cardCount;
  doc["schedules"] = db.scheduleCount;

  JsonArray arr = doc["doors"].to<JsonArray>();
  for (int i = 0; i < DOOR_COUNT; i++) {
    JsonObject d = arr.add<JsonObject>();
    d["open"] = doors[i].open;
    d["unlocked"] = doors[i].unlocked;
    d["alarm"] = doors[i].alarm;
  }

  Event recent[RECENT_EVENTS];
  size_t n = eventLogRecent(recent, RECENT_EVENTS);
  JsonArray events = doc["events"].to<JsonArray>();
  static const uint8_t zeroUid[UID_LEN] = {0};
  for (size_t i = 0; i < n; i++) {
    const Event &e = recent[i];
    JsonObject o = events.add<JsonObject>();
    o["id"] = e.id;
    o["ts"] = e.timestamp;
    o["tv"] = (e.flags & EVENT_FLAG_TIME_VALID) != 0;
    o["door"] = e.doorId == DOOR_NONE ? 0 : e.doorId + 1;
    o["type"] = e.eventType;
    o["reason"] = e.reason;
    if (memcmp(e.uid, zeroUid, UID_LEN) != 0) {
      char hex[UID_LEN * 2 + 1];
      cardUidToHex(e.uid, hex);
      o["card"] = hex;
    }
  }
  sendJson(200, doc);
}

static void handleGetSettings() {
  if (!authorize()) {
    return;
  }
  const Settings &s = g_settings;
  JsonDocument doc;
  doc["controllerId"] = s.controllerId;
  doc["ip"] = s.ip.toString();
  doc["subnet"] = s.subnet.toString();
  doc["gateway"] = s.gateway == IPAddress(0, 0, 0, 0) ? "" : s.gateway.toString();
  doc["dns"] = s.dns == IPAddress(0, 0, 0, 0) ? "" : s.dns.toString();
  doc["mqttHost"] = s.mqttHost;
  doc["mqttPort"] = s.mqttPort;
  doc["mqttUser"] = s.mqttUser;
  // Secrets are never sent back, only whether they are set.
  doc["mqttPassSet"] = s.mqttPass[0] != '\0';
  doc["mqttTls"] = s.mqttTls;
  doc["caSet"] = g_mqttCaCert.length() > 0;
  doc["ntp"] = s.ntpServer;
  doc["tz"] = s.tzOffsetMin;
  doc["contactClosedLow"] = s.contactClosedLow;
  doc["relockOnClose"] = s.relockOnClose;
  JsonArray doors = doc["doors"].to<JsonArray>();
  for (int i = 0; i < DOOR_COUNT; i++) {
    JsonObject d = doors.add<JsonObject>();
    d["unlockMs"] = s.unlockMs[i];
    d["openTooLongMs"] = s.openTooLongMs[i];
    d["contact"] = (s.contactMask & (1 << i)) != 0;
    d["button"] = (s.buttonMask & (1 << i)) != 0;
  }
  sendJson(200, doc);
}

static void handlePostSettings() {
  if (!authorize()) {
    return;
  }
  JsonDocument doc;
  if (!parseJsonBody(doc)) {
    return;
  }
  // Start from the current settings: fields missing in the request stay as they are.
  Settings s = g_settings;
  readStr(doc["controllerId"], s.controllerId, sizeof(s.controllerId));
  if ((!doc["ip"].isNull() && !readIp(doc["ip"], s.ip, false)) ||
      (!doc["subnet"].isNull() && !readIp(doc["subnet"], s.subnet, false))) {
    sendError(400, "Некорректный IP-адрес или маска");
    return;
  }
  if ((!doc["gateway"].isNull() && !readIp(doc["gateway"], s.gateway, true)) ||
      (!doc["dns"].isNull() && !readIp(doc["dns"], s.dns, true))) {
    sendError(400, "Некорректный адрес шлюза или DNS");
    return;
  }
  readStr(doc["mqttHost"], s.mqttHost, sizeof(s.mqttHost));
  if (!doc["mqttPort"].isNull()) {
    long port = doc["mqttPort"] | 0L;
    if (port < 1 || port > 65535) {
      sendError(400, "Порт сервера от 1 до 65535");
      return;
    }
    s.mqttPort = static_cast<uint16_t>(port);
  }
  readStr(doc["mqttUser"], s.mqttUser, sizeof(s.mqttUser));
  const char *pass = doc["mqttPass"] | "";
  if (pass[0] != '\0') {
    strlcpy(s.mqttPass, pass, sizeof(s.mqttPass));
  }
  if (doc["mqttPassClear"] | false) {
    s.mqttPass[0] = '\0';
  }
  if (!doc["mqttTls"].isNull()) {
    s.mqttTls = doc["mqttTls"] | false;
  }
  readStr(doc["ntp"], s.ntpServer, sizeof(s.ntpServer));
  if (!doc["tz"].isNull()) {
    s.tzOffsetMin = static_cast<int16_t>(doc["tz"] | 0);
  }
  if (!doc["contactClosedLow"].isNull()) {
    s.contactClosedLow = doc["contactClosedLow"] | true;
  }
  if (!doc["relockOnClose"].isNull()) {
    s.relockOnClose = doc["relockOnClose"] | true;
  }
  JsonArrayConst doors = doc["doors"];
  if (!doors.isNull()) {
    if (doors.size() != DOOR_COUNT) {
      sendError(400, "Нужны настройки всех " + String(DOOR_COUNT) + " дверей");
      return;
    }
    s.contactMask = 0;
    s.buttonMask = 0;
    for (int i = 0; i < DOOR_COUNT; i++) {
      JsonObjectConst d = doors[i];
      s.unlockMs[i] = d["unlockMs"] | s.unlockMs[i];
      s.openTooLongMs[i] = d["openTooLongMs"] | s.openTooLongMs[i];
      if (d["contact"] | false) {
        s.contactMask |= 1 << i;
      }
      if (d["button"] | false) {
        s.buttonMask |= 1 << i;
      }
    }
  }

  String caPem = doc["ca"] | "";
  bool caClear = doc["caClear"] | false;
  bool haveCa = caPem.length() > 0 || (g_mqttCaCert.length() > 0 && !caClear);
  if (s.mqttTls && !haveCa) {
    sendError(400, "Для TLS нужен сертификат центра сертификации (CA)");
    return;
  }

  String err;
  if (!settingsValidate(s, err)) {
    sendError(400, err);
    return;
  }
  if ((caPem.length() > 0 || caClear) && !settingsSaveCaCert(caPem, err)) {
    sendError(400, err);
    return;
  }
  if (!settingsSave(s, err)) {
    sendError(500, err);
    return;
  }
  LOGI("web", "settings saved from %s, restarting", s_server.client().remoteIP().toString().c_str());
  sendOk();
  s_restartRequested = true;
}

static void handleTime() {
  if (!authorize()) {
    return;
  }
  JsonDocument doc;
  if (!parseJsonBody(doc)) {
    return;
  }
  uint32_t ts = doc["ts"] | 0;
  if (ts < MIN_VALID_EPOCH) {
    sendError(400, "Некорректное время");
    return;
  }
  clockSetTime(ts);
  LOGI("web", "time set to %lu", (unsigned long)ts);
  sendOk();
}

static void handleOpen() {
  if (!authorize()) {
    return;
  }
  JsonDocument doc;
  if (!parseJsonBody(doc)) {
    return;
  }
  int door = doc["door"] | 0;
  if (door < 1 || door > DOOR_COUNT) {
    sendError(400, "Нет такой двери");
    return;
  }
  doorsUnlock(door - 1);
  eventEmit(EVT_REMOTE_OPEN, door - 1, nullptr, OPEN_BY_WEB);
  sendOk();
}

static void handlePassword() {
  if (!authorize()) {
    return;
  }
  JsonDocument doc;
  if (!parseJsonBody(doc)) {
    return;
  }
  const char *current = doc["current"] | "";
  const char *password = doc["password"] | "";
  if (!settingsCheckAdminPassword(current)) {
    sendError(400, "Текущий пароль неверен");
    return;
  }
  String err;
  if (!settingsSetAdminPassword(password, err)) {
    sendError(400, err);
    return;
  }
  LOGI("web", "admin password changed");
  sendOk();
}

static void handleReboot() {
  if (!authorize()) {
    return;
  }
  JsonDocument doc;
  if (!parseJsonBody(doc)) {
    return;
  }
  sendOk();
  s_restartRequested = true;
}

static void handleNotFound() { sendError(404, "Не найдено"); }

// ---------------------------------------------------------------------------
// Task
// ---------------------------------------------------------------------------

static bool shouldRun() {
  NetState st = networkState();
  return st == NET_NOT_CONFIGURED || st == NET_CONNECTING;
}

void webTask(void *) {
  static const char *headers[] = {"Authorization", "Content-Type"};
  s_server.collectHeaders(headers, 2);
  s_server.on("/", HTTP_GET, handlePage);
  s_server.on("/api/status", HTTP_GET, handleStatus);
  s_server.on("/api/settings", HTTP_GET, handleGetSettings);
  s_server.on("/api/settings", HTTP_POST, handlePostSettings);
  s_server.on("/api/time", HTTP_POST, handleTime);
  s_server.on("/api/open", HTTP_POST, handleOpen);
  s_server.on("/api/password", HTTP_POST, handlePassword);
  s_server.on("/api/reboot", HTTP_POST, handleReboot);
  s_server.onNotFound(handleNotFound);

  for (;;) {
    bool run = shouldRun();
    if (run && !s_running) {
      s_server.begin();
      s_running = true;
      LOGI("web", "web interface open: http://%s/", g_settings.ip.toString().c_str());
    } else if (!run && s_running) {
      s_server.stop();
      s_running = false;
      LOGI("web", "web interface closed: controller is managed by the server");
    }
    if (s_running) {
      s_server.handleClient();
    }
    if (s_restartRequested) {
      // Let the response reach the browser before the network goes down.
      vTaskDelay(pdMS_TO_TICKS(500));
      systemRestart("settings changed in web interface");
    }
    vTaskDelay(pdMS_TO_TICKS(s_running ? 5 : 500));
  }
}
