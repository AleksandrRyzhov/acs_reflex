// PCF8574 access. Both functions take the I2C mutex themselves.
#pragma once

#include <Arduino.h>

bool pcfRead(uint8_t addr, uint8_t &value);
bool pcfWrite(uint8_t addr, uint8_t value);
