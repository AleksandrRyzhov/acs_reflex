#include "i2c_bus.h"

#include <Wire.h>
#include <driver/gpio.h>

#include "app_log.h"
#include "hw_config.h"

static SemaphoreHandle_t s_mutex = nullptr;
static volatile uint32_t s_lockedAt = 0;  // millis() when taken, 0 when free
static uint8_t s_consecutiveErrors = 0;

static void startWire() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, I2C_FREQ_HZ);
  Wire.setTimeOut(I2C_TRANSACTION_TIMEOUT_MS);
}

static void recoverBus() {
  LOGW("i2c", "bus recovery");
  Wire.end();
  pinMode(PIN_I2C_SDA, INPUT_PULLUP);
  pinMode(PIN_I2C_SCL, OUTPUT_OPEN_DRAIN);
  for (int i = 0; i < 9 && digitalRead(PIN_I2C_SDA) == LOW; i++) {
    digitalWrite(PIN_I2C_SCL, LOW);
    delayMicroseconds(5);
    digitalWrite(PIN_I2C_SCL, HIGH);
    delayMicroseconds(5);
  }
  // STOP: SDA low -> high while SCL is high.
  pinMode(PIN_I2C_SDA, OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_I2C_SDA, LOW);
  delayMicroseconds(5);
  digitalWrite(PIN_I2C_SCL, HIGH);
  delayMicroseconds(5);
  digitalWrite(PIN_I2C_SDA, HIGH);
  delayMicroseconds(5);
  startWire();
}

bool i2cInit() {
  s_mutex = xSemaphoreCreateMutex();
  if (s_mutex == nullptr) {
    return false;
  }
  startWire();
  return true;
}

bool i2cLock(uint32_t timeoutMs) {
  if (xSemaphoreTake(s_mutex, pdMS_TO_TICKS(timeoutMs)) != pdTRUE) {
    LOGE("i2c", "lock timeout");
    return false;
  }
  uint32_t now = millis();
  s_lockedAt = now == 0 ? 1 : now;
  return true;
}

void i2cUnlock() {
  s_lockedAt = 0;
  xSemaphoreGive(s_mutex);
}

uint32_t i2cHeldMs() {
  uint32_t at = s_lockedAt;
  return at == 0 ? 0 : millis() - at;
}

void i2cReportResult(bool ok) {
  if (ok) {
    s_consecutiveErrors = 0;
    return;
  }
  if (++s_consecutiveErrors >= I2C_ERRORS_BEFORE_RECOVERY) {
    s_consecutiveErrors = 0;
    // A missing device only NACKs; the bus needs recovery only when a slave holds SDA low.
    if (gpio_get_level(static_cast<gpio_num_t>(PIN_I2C_SDA)) == 0) {
      recoverBus();
    }
  }
}

bool i2cProbe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}
