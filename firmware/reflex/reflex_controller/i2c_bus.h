// Shared I2C bus: one mutex for RTC, both PCF8574 and the OLED.
#pragma once

#include <Arduino.h>

bool i2cInit();

// Every bus access must happen between i2cLock() and i2cUnlock().
bool i2cLock(uint32_t timeoutMs = 1000);
void i2cUnlock();

// How long the mutex has been held right now (0 if free). Used by the supervisor watchdog.
uint32_t i2cHeldMs();

// Report the result of a transaction made under the lock. After several consecutive
// failures the bus is recovered (9 SCL pulses + STOP) — a slave stuck mid-byte holds SDA low.
void i2cReportResult(bool ok);

bool i2cProbe(uint8_t addr);  // caller holds the lock
