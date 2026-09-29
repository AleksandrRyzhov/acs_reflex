// Runtime settings, stored in NVS (internal flash). Edited in the web interface.
// Network addressing is static only.
#pragma once

#include <Arduino.h>
#include <IPAddress.h>

#include "hw_config.h"

struct Settings {
  char controllerId[32];  // MQTT topic segment: letters, digits, '-', '_'

  IPAddress ip;
  IPAddress subnet;
  IPAddress gateway;  // 0.0.0.0 = none
  IPAddress dns;      // 0.0.0.0 = none (then mqtt_host and ntp must be IP addresses)

  char mqttHost[64];  // empty = no server, the controller works standalone
  uint16_t mqttPort;
  char mqttUser[48];
  char mqttPass[64];
  bool mqttTls;  // requires a CA certificate

  char ntpServer[64];
  int16_t tzOffsetMin;  // local time = UTC + offset, used for schedules

  uint32_t unlockMs[DOOR_COUNT];
  uint32_t openTooLongMs[DOOR_COUNT];
  uint8_t contactMask;    // bit i = door i+1 has a door contact wired
  uint8_t buttonMask;     // bit i = door i+1 has an exit button wired
  bool contactClosedLow;  // contact reads LOW when the door is closed
  bool relockOnClose;     // relock as soon as the door closes after an authorised opening
};

// Loaded once at boot and never changed afterwards: saving new settings reboots the
// controller, so tasks can read g_settings without locking.
extern Settings g_settings;
extern String g_mqttCaCert;

void settingsLoad();
void settingsDefaults(Settings &s);
bool settingsValidate(const Settings &s, String &err);
bool settingsSave(const Settings &s, String &err);
bool settingsSaveCaCert(const String &pem, String &err);

// Everything back to factory state, including the admin password. Cards and events stay.
void settingsFactoryReset();

bool settingsCheckAdminPassword(const char *password);
bool settingsSetAdminPassword(const char *password, String &err);
bool settingsAdminPasswordIsFactory();
