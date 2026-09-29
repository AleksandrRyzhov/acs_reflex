#include "io_expander.h"

#include <Wire.h>

#include "hw_config.h"
#include "i2c_bus.h"

bool pcfRead(uint8_t addr, uint8_t &value) {
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  bool ok = Wire.requestFrom(addr, (uint8_t)1) == 1;
  if (ok) {
    value = Wire.read();
  }
  i2cReportResult(ok);
  i2cUnlock();
  return ok;
}

bool pcfWrite(uint8_t addr, uint8_t value) {
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  Wire.beginTransmission(addr);
  Wire.write(value);
  bool ok = Wire.endTransmission() == 0;
  i2cReportResult(ok);
  i2cUnlock();
  return ok;
}
