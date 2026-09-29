#include "app_settings.h"

#include <Preferences.h>
#include <esp_mac.h>
#include <esp_random.h>
#include <mbedtls/sha256.h>

#include "app_log.h"

Settings g_settings;
String g_mqttCaCert;

static constexpr const char *NVS_NAMESPACE = "reflex";
static constexpr uint32_t SCHEMA_VERSION = 2;
static constexpr size_t MAX_CA_CERT = 3900;  // NVS string limit is 4000 bytes
static constexpr size_t SALT_LEN = 16;
static constexpr size_t HASH_LEN = 32;
static constexpr size_t MIN_PASSWORD_LEN = 6;

// --- Password -------------------------------------------------------------------------

static void hashPassword(const uint8_t salt[SALT_LEN], const char *password, uint8_t out[HASH_LEN]) {
  mbedtls_sha256_context ctx;
  mbedtls_sha256_init(&ctx);
  mbedtls_sha256_starts(&ctx, 0);
  mbedtls_sha256_update(&ctx, salt, SALT_LEN);
  mbedtls_sha256_update(&ctx, reinterpret_cast<const uint8_t *>(password), strlen(password));
  mbedtls_sha256_finish(&ctx, out);
  mbedtls_sha256_free(&ctx);
}

static bool writePassword(Preferences &prefs, const char *password, bool isFactory) {
  uint8_t salt[SALT_LEN];
  uint8_t hash[HASH_LEN];
  esp_fill_random(salt, sizeof(salt));
  hashPassword(salt, password, hash);
  return prefs.putBytes("pw_salt", salt, sizeof(salt)) == sizeof(salt) &&
         prefs.putBytes("pw_hash", hash, sizeof(hash)) == sizeof(hash) && prefs.putBool("pw_factory", isFactory);
}

bool settingsCheckAdminPassword(const char *password) {
  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, true);
  uint8_t salt[SALT_LEN];
  uint8_t stored[HASH_LEN];
  bool ok = prefs.getBytes("pw_salt", salt, sizeof(salt)) == sizeof(salt) &&
            prefs.getBytes("pw_hash", stored, sizeof(stored)) == sizeof(stored);
  prefs.end();
  if (!ok) {
    return false;
  }
  uint8_t hash[HASH_LEN];
  hashPassword(salt, password, hash);
  // Constant-time comparison.
  uint8_t diff = 0;
  for (size_t i = 0; i < HASH_LEN; i++) {
    diff |= hash[i] ^ stored[i];
  }
  return diff == 0;
}

bool settingsSetAdminPassword(const char *password, String &err) {
  if (strlen(password) < MIN_PASSWORD_LEN) {
    err = "Пароль короче " + String(MIN_PASSWORD_LEN) + " символов";
    return false;
  }
  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, false);
  bool ok = writePassword(prefs, password, false);
  prefs.end();
  if (!ok) {
    err = "Не удалось записать во флеш-память";
  }
  return ok;
}

bool settingsAdminPasswordIsFactory() {
  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, true);
  bool factory = prefs.getBool("pw_factory", true);
  prefs.end();
  return factory;
}

// --- Defaults and validation ------------------------------------------------------------

void settingsDefaults(Settings &s) {
  memset(&s, 0, sizeof(s));
  uint8_t mac[6] = {0};
  esp_read_mac(mac, ESP_MAC_ETH);
  snprintf(s.controllerId, sizeof(s.controllerId), "reflex-%02x%02x%02x", mac[3], mac[4], mac[5]);
  s.ip = FACTORY_IP;
  s.subnet = FACTORY_SUBNET;
  s.gateway = FACTORY_GATEWAY;
  s.dns = IPAddress(0, 0, 0, 0);
  s.mqttPort = 1883;
  s.tzOffsetMin = 180;
  for (int i = 0; i < DOOR_COUNT; i++) {
    s.unlockMs[i] = DEFAULT_UNLOCK_MS;
    s.openTooLongMs[i] = DEFAULT_OPEN_TOO_LONG_MS;
  }
  s.contactMask = 0x0F;
  s.buttonMask = 0x0F;
  s.contactClosedLow = true;
  s.relockOnClose = true;
}

static bool isValidMask(IPAddress mask) {
  uint32_t m = (static_cast<uint32_t>(mask[0]) << 24) | (mask[1] << 16) | (mask[2] << 8) | mask[3];
  if (m == 0) {
    return false;
  }
  // Contiguous ones followed by zeros.
  uint32_t inverted = ~m;
  return (inverted & (inverted + 1)) == 0;
}

static bool isZero(IPAddress a) { return a == IPAddress(0, 0, 0, 0); }

static bool sameSubnet(IPAddress a, IPAddress b, IPAddress mask) {
  for (int i = 0; i < 4; i++) {
    if ((a[i] & mask[i]) != (b[i] & mask[i])) {
      return false;
    }
  }
  return true;
}

static bool isIpLiteral(const char *host) {
  IPAddress tmp;
  return tmp.fromString(host);
}

bool settingsValidate(const Settings &s, String &err) {
  size_t idLen = strlen(s.controllerId);
  if (idLen == 0) {
    err = "Не задан идентификатор контроллера";
    return false;
  }
  for (size_t i = 0; i < idLen; i++) {
    char c = s.controllerId[i];
    if (!isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_') {
      err = "Идентификатор: только латинские буквы, цифры, «-» и «_»";
      return false;
    }
  }
  if (isZero(s.ip) || s.ip[0] == 127 || s.ip[0] >= 224) {
    err = "Недопустимый IP-адрес контроллера";
    return false;
  }
  if (!isValidMask(s.subnet)) {
    err = "Недопустимая маска подсети";
    return false;
  }
  if (!isZero(s.gateway) && !sameSubnet(s.ip, s.gateway, s.subnet)) {
    err = "Шлюз не в подсети контроллера";
    return false;
  }
  if (s.mqttHost[0] != '\0') {
    if (s.mqttPort == 0) {
      err = "Не задан порт сервера";
      return false;
    }
    if (isZero(s.dns) && !isIpLiteral(s.mqttHost)) {
      err = "Сервер задан именем, но не задан DNS: укажите IP-адрес сервера или DNS";
      return false;
    }
  }
  if (s.ntpServer[0] != '\0' && isZero(s.dns) && !isIpLiteral(s.ntpServer)) {
    err = "NTP-сервер задан именем, но не задан DNS";
    return false;
  }
  if (s.tzOffsetMin < -720 || s.tzOffsetMin > 840) {
    err = "Недопустимый часовой пояс";
    return false;
  }
  for (int i = 0; i < DOOR_COUNT; i++) {
    if (s.unlockMs[i] < 500 || s.unlockMs[i] > 120000) {
      err = "Дверь " + String(i + 1) + ": время открытия от 0.5 до 120 с";
      return false;
    }
    if (s.openTooLongMs[i] < 5000 || s.openTooLongMs[i] > 3600000) {
      err = "Дверь " + String(i + 1) + ": «открыта слишком долго» от 5 с до 1 ч";
      return false;
    }
  }
  return true;
}

// --- NVS ----------------------------------------------------------------------------------

static void readString(Preferences &prefs, const char *key, char *dst, size_t size) {
  String v = prefs.getString(key, dst);
  strlcpy(dst, v.c_str(), size);
}

static IPAddress readIp(Preferences &prefs, const char *key, IPAddress fallback) {
  return IPAddress(prefs.getUInt(key, static_cast<uint32_t>(fallback)));
}

void settingsLoad() {
  settingsDefaults(g_settings);
  Settings &s = g_settings;

  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, false);
  if (!prefs.isKey("pw_hash")) {
    writePassword(prefs, FACTORY_ADMIN_PASSWORD, true);
  }
  if (prefs.getUInt("schema", 0) == SCHEMA_VERSION) {
    readString(prefs, "ctrl_id", s.controllerId, sizeof(s.controllerId));
    s.ip = readIp(prefs, "ip", s.ip);
    s.subnet = readIp(prefs, "mask", s.subnet);
    s.gateway = readIp(prefs, "gw", s.gateway);
    s.dns = readIp(prefs, "dns", s.dns);
    readString(prefs, "mq_host", s.mqttHost, sizeof(s.mqttHost));
    s.mqttPort = prefs.getUShort("mq_port", s.mqttPort);
    readString(prefs, "mq_user", s.mqttUser, sizeof(s.mqttUser));
    readString(prefs, "mq_pass", s.mqttPass, sizeof(s.mqttPass));
    s.mqttTls = prefs.getBool("mq_tls", s.mqttTls);
    readString(prefs, "ntp", s.ntpServer, sizeof(s.ntpServer));
    s.tzOffsetMin = prefs.getShort("tz", s.tzOffsetMin);
    for (int i = 0; i < DOOR_COUNT; i++) {
      char key[12];
      snprintf(key, sizeof(key), "unlock%d", i);
      s.unlockMs[i] = prefs.getUInt(key, s.unlockMs[i]);
      snprintf(key, sizeof(key), "otl%d", i);
      s.openTooLongMs[i] = prefs.getUInt(key, s.openTooLongMs[i]);
    }
    s.contactMask = prefs.getUChar("contacts", s.contactMask);
    s.buttonMask = prefs.getUChar("buttons", s.buttonMask);
    s.contactClosedLow = prefs.getBool("c_low", s.contactClosedLow);
    s.relockOnClose = prefs.getBool("relock", s.relockOnClose);
    g_mqttCaCert = prefs.getString("ca", "");
  } else {
    LOGW("config", "no saved settings, factory defaults in use");
  }
  prefs.end();

  String err;
  if (!settingsValidate(s, err)) {
    // Should not happen (settings are validated before saving), but a controller that is
    // unreachable because of a bad address is worse than one with factory settings.
    LOGE("config", "saved settings invalid (%s), factory defaults in use", err.c_str());
    settingsDefaults(s);
    g_mqttCaCert = "";
  }
  if (s.mqttTls && g_mqttCaCert.length() == 0) {
    LOGE("config", "TLS enabled but no CA certificate: server connection disabled");
  }
  LOGI("config", "id=%s ip=%s mqtt=%s:%u tls=%d", s.controllerId, s.ip.toString().c_str(),
       s.mqttHost[0] ? s.mqttHost : "-", s.mqttPort, s.mqttTls);
}

bool settingsSave(const Settings &s, String &err) {
  if (!settingsValidate(s, err)) {
    return false;
  }
  Preferences prefs;
  if (!prefs.begin(NVS_NAMESPACE, false)) {
    err = "Не удалось открыть флеш-память";
    return false;
  }
  prefs.putString("ctrl_id", s.controllerId);
  prefs.putUInt("ip", static_cast<uint32_t>(s.ip));
  prefs.putUInt("mask", static_cast<uint32_t>(s.subnet));
  prefs.putUInt("gw", static_cast<uint32_t>(s.gateway));
  prefs.putUInt("dns", static_cast<uint32_t>(s.dns));
  prefs.putString("mq_host", s.mqttHost);
  prefs.putUShort("mq_port", s.mqttPort);
  prefs.putString("mq_user", s.mqttUser);
  prefs.putString("mq_pass", s.mqttPass);
  prefs.putBool("mq_tls", s.mqttTls);
  prefs.putString("ntp", s.ntpServer);
  prefs.putShort("tz", s.tzOffsetMin);
  for (int i = 0; i < DOOR_COUNT; i++) {
    char key[12];
    snprintf(key, sizeof(key), "unlock%d", i);
    prefs.putUInt(key, s.unlockMs[i]);
    snprintf(key, sizeof(key), "otl%d", i);
    prefs.putUInt(key, s.openTooLongMs[i]);
  }
  prefs.putUChar("contacts", s.contactMask);
  prefs.putUChar("buttons", s.buttonMask);
  prefs.putBool("c_low", s.contactClosedLow);
  prefs.putBool("relock", s.relockOnClose);
  // Written last: a power cut in the middle leaves the previous schema marker absent only
  // for a first save, and then the controller boots with factory defaults, never garbage.
  bool ok = prefs.putUInt("schema", SCHEMA_VERSION) == sizeof(uint32_t);
  prefs.end();
  if (!ok) {
    err = "Не удалось записать во флеш-память";
  }
  return ok;
}

bool settingsSaveCaCert(const String &pem, String &err) {
  if (pem.length() > MAX_CA_CERT) {
    err = "Сертификат больше " + String(MAX_CA_CERT) + " байт";
    return false;
  }
  if (pem.length() > 0 && pem.indexOf("-----BEGIN CERTIFICATE-----") < 0) {
    err = "Это не сертификат в формате PEM";
    return false;
  }
  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, false);
  bool ok = pem.length() == 0 ? (prefs.remove("ca") || !prefs.isKey("ca")) : prefs.putString("ca", pem) > 0;
  prefs.end();
  if (!ok) {
    err = "Не удалось записать во флеш-память";
  }
  return ok;
}

void settingsFactoryReset() {
  Preferences prefs;
  prefs.begin(NVS_NAMESPACE, false);
  prefs.clear();
  writePassword(prefs, FACTORY_ADMIN_PASSWORD, true);
  prefs.end();
  LOGW("config", "factory reset done");
}
