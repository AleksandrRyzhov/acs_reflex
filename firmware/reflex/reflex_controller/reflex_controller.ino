// Reflex access controller: ESP32 + W5500 + SD + DS3231 + 2x PCF8574 + SSD1315 + 4 Wiegand readers.
//
// Core 1 (access, never waits for network or SD):  wiegandTask, inputsTask
// Core 0 (I/O):                                     storageTask, networkTask, displayTask, supervisorTask, webTask
//
// Wiring, web interface and the MQTT protocol: ../README.md

#include <SD.h>
#include <SPI.h>

#include "access.h"
#include "app_log.h"
#include "app_settings.h"
#include "card_db.h"
#include "doors.h"
#include "event_log.h"
#include "hw_config.h"
#include "i2c_bus.h"
#include "mqtt_link.h"
#include "oled_display.h"
#include "rtc_clock.h"
#include "system_control.h"
#include "web_ui.h"
#include "wiegand.h"

extern TaskHandle_t g_networkTaskHandle;

static constexpr uint32_t SD_SPI_HZ = 16000000;

static void startTask(TaskFunction_t fn, const char *name, uint32_t stack, UBaseType_t prio, BaseType_t core,
                      TaskHandle_t *handle = nullptr) {
  if (xTaskCreatePinnedToCore(fn, name, stack, nullptr, prio, handle, core) != pdPASS) {
    systemRestart("task creation failed");
  }
}

void setup() {
  Serial.begin(115200);
  esp_reset_reason_t resetReason = esp_reset_reason();
  LOGI("boot", "Reflex controller %s, reset reason %d", FW_VERSION, resetReason);

  // Relays first: PCF8574 outputs survive an ESP32 reset.
  if (!i2cInit()) {
    systemRestart("I2C init failed");
  }
  doorsEarlyInit();

  // Both chip selects high before any SPI traffic, otherwise W5500 answers SD commands.
  pinMode(PIN_CS_W5500, OUTPUT);
  digitalWrite(PIN_CS_W5500, HIGH);
  pinMode(PIN_CS_SD, OUTPUT);
  digitalWrite(PIN_CS_SD, HIGH);
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, -1);

  // Every module below is optional at start: a missing one is reported and the rest works.
  bool sdOk = SD.begin(PIN_CS_SD, SPI, SD_SPI_HZ, "/sd", 3);
  if (!sdOk) {
    LOGE("boot", "SD card not found: events are kept in RAM until reboot");
  }

  settingsLoad();
  clockInit();
  cardDbInit();
  if (!eventLogInit(sdOk)) {
    systemRestart("event log init failed");
  }
  doorsInit();
  // Before the W5500 is started by the network task: see wiegand.h.
  if (!wiegandInit()) {
    LOGE("boot", "Wiegand init failed");
  }
  networkInit();
  if (!displayInit()) {
    LOGW("boot", "OLED not found, will keep looking for it");
  }

  systemWatchdogInit();

  startTask(wiegandTask, "wiegand", 4096, PRIO_WIEGAND, CORE_ACCESS);
  startTask(inputsTask, "inputs", 4096, PRIO_INPUTS, CORE_ACCESS);
  startTask(networkTask, "network", 12288, PRIO_NETWORK, CORE_NET, &g_networkTaskHandle);
  startTask(storageTask, "storage", 6144, PRIO_STORAGE, CORE_NET);
  startTask(displayTask, "display", 4096, PRIO_DISPLAY, CORE_NET);
  startTask(supervisorTask, "supervisor", 4096, PRIO_SUPERVISOR, CORE_NET);
  startTask(webTask, "web", 8192, PRIO_WEB, CORE_NET);

  eventEmit(EVT_CONTROLLER_START, DOOR_NONE, nullptr, static_cast<uint8_t>(resetReason));
  LOGI("boot", "started, free heap %lu", (unsigned long)ESP.getFreeHeap());
}

void loop() {
  // All work is done by the tasks above.
  vTaskDelete(nullptr);
}
