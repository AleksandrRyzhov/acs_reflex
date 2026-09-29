#include "system_control.h"

#include <esp_task_wdt.h>

#include "app_log.h"
#include "app_settings.h"
#include "event_log.h"
#include "hw_config.h"
#include "i2c_bus.h"
#include "rtc_clock.h"

static constexpr uint32_t SUPERVISOR_PERIOD_MS = 250;
static constexpr uint32_t NETWORK_HEARTBEAT_LIMIT_MS = 60000;
static constexpr uint32_t HEAP_REPORT_PERIOD_MS = 60000;

static volatile uint32_t s_networkHeartbeatMs = 0;

void systemWatchdogInit() {
  esp_task_wdt_config_t cfg = {};
  cfg.timeout_ms = TWDT_TIMEOUT_MS;
  cfg.idle_core_mask = (1 << 0) | (1 << 1);
  cfg.trigger_panic = true;
  esp_err_t err = esp_task_wdt_reconfigure(&cfg);
  if (err == ESP_ERR_INVALID_STATE) {
    err = esp_task_wdt_init(&cfg);
  }
  if (err != ESP_OK) {
    LOGE("system", "task watchdog setup failed: %d", err);
  }
}

void systemHeartbeatNetwork() {
  uint32_t now = millis();
  s_networkHeartbeatMs = now == 0 ? 1 : now;
}

void systemRestart(const char *reason) {
  LOGE("system", "restart: %s", reason);
  eventLogShutdown();
  Serial.flush();
  esp_restart();
}

// The only way back into a controller with a forgotten IP address or password.
static void checkFactoryResetButton(uint32_t now) {
  static uint32_t pressedSince = 0;
  if (digitalRead(PIN_FACTORY_RESET) == HIGH) {
    if (pressedSince != 0) {
      LOGI("system", "BOOT released, factory reset cancelled");
    }
    pressedSince = 0;
    return;
  }
  if (pressedSince == 0) {
    pressedSince = now == 0 ? 1 : now;
    LOGW("system", "BOOT pressed: hold %lu s for factory reset", (unsigned long)(FACTORY_RESET_HOLD_MS / 1000));
    return;
  }
  if (now - pressedSince >= FACTORY_RESET_HOLD_MS) {
    settingsFactoryReset();
    systemRestart("factory reset by BOOT button");
  }
}

void supervisorTask(void *) {
  esp_task_wdt_add(nullptr);
  pinMode(PIN_FACTORY_RESET, INPUT_PULLUP);
  uint32_t lastHeapReport = millis();
  for (;;) {
    esp_task_wdt_reset();
    uint32_t now = millis();

    // No I2C transaction lasts more than a few tens of ms (OLED pages are sent one by
    // one), so a mutex held this long means a stuck task or a stuck bus.
    if (i2cHeldMs() > I2C_MUTEX_WATCHDOG_MS) {
      systemRestart("I2C mutex held too long");
    }

    uint32_t hb = s_networkHeartbeatMs;
    if (hb != 0 && now - hb > NETWORK_HEARTBEAT_LIMIT_MS) {
      systemRestart("network task stuck");
    }

    clockService();
    checkFactoryResetButton(now);

    if (now - lastHeapReport >= HEAP_REPORT_PERIOD_MS) {
      lastHeapReport = now;
      LOGI("system", "heap free=%lu min=%lu", (unsigned long)ESP.getFreeHeap(), (unsigned long)ESP.getMinFreeHeap());
    }
    vTaskDelay(pdMS_TO_TICKS(SUPERVISOR_PERIOD_MS));
  }
}
