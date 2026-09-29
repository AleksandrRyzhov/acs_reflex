#include "rtc_clock.h"

#include <Wire.h>
#include <sys/time.h>

#include "app_log.h"
#include "app_settings.h"
#include "hw_config.h"
#include "i2c_bus.h"

static constexpr uint8_t REG_TIME = 0x00;
static constexpr uint8_t REG_CONTROL = 0x0E;
static constexpr uint8_t REG_STATUS = 0x0F;
static constexpr uint8_t STATUS_OSF = 0x80;

static bool s_rtcPresent = false;
static volatile bool s_timeValid = false;
static volatile bool s_rtcWritePending = false;
static uint32_t s_lastResyncMs = 0;
static uint32_t s_lastProbeMs = 0;

static uint8_t bcd2bin(uint8_t v) { return (v >> 4) * 10 + (v & 0x0F); }
static uint8_t bin2bcd(uint8_t v) { return ((v / 10) << 4) | (v % 10); }

// Days since 1970-01-01 for a proleptic Gregorian date (H. Hinnant's algorithm).
static int64_t daysFromCivil(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return static_cast<int64_t>(era) * 146097 + static_cast<int64_t>(doe) - 719468;
}

static void setSystemTime(time_t utc) {
  struct timeval tv = {utc, 0};
  settimeofday(&tv, nullptr);
}

// Caller holds the I2C lock.
static bool rtcReadRegs(uint8_t reg, uint8_t *buf, uint8_t len) {
  Wire.beginTransmission(I2C_ADDR_RTC);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) {
    return false;
  }
  if (Wire.requestFrom(I2C_ADDR_RTC, len) != len) {
    return false;
  }
  for (uint8_t i = 0; i < len; i++) {
    buf[i] = Wire.read();
  }
  return true;
}

static bool rtcWriteRegs(uint8_t reg, const uint8_t *buf, uint8_t len) {
  Wire.beginTransmission(I2C_ADDR_RTC);
  Wire.write(reg);
  Wire.write(buf, len);
  return Wire.endTransmission() == 0;
}

// Returns false if the RTC is unreachable or its oscillator stopped (battery was empty).
static bool rtcRead(time_t &utc) {
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  uint8_t status = 0;
  uint8_t r[7];
  bool ok = rtcReadRegs(REG_STATUS, &status, 1) && rtcReadRegs(REG_TIME, r, sizeof(r));
  i2cReportResult(ok);
  i2cUnlock();
  if (!ok || (status & STATUS_OSF)) {
    return false;
  }
  int sec = bcd2bin(r[0] & 0x7F);
  int min = bcd2bin(r[1] & 0x7F);
  int hour = bcd2bin(r[2] & 0x3F);  // 24h mode is always written by rtcWrite()
  int day = bcd2bin(r[4] & 0x3F);
  int month = bcd2bin(r[5] & 0x1F);
  int year = 2000 + bcd2bin(r[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59 || sec > 59) {
    return false;
  }
  utc = static_cast<time_t>(daysFromCivil(year, month, day) * 86400 + hour * 3600 + min * 60 + sec);
  return utc >= MIN_VALID_EPOCH;
}

static bool rtcWrite(time_t utc) {
  struct tm t;
  gmtime_r(&utc, &t);
  uint8_t r[7] = {
    bin2bcd(t.tm_sec),
    bin2bcd(t.tm_min),
    bin2bcd(t.tm_hour),
    static_cast<uint8_t>(t.tm_wday == 0 ? 7 : t.tm_wday),
    bin2bcd(t.tm_mday),
    bin2bcd(t.tm_mon + 1),
    bin2bcd((t.tm_year + 1900) % 100),
  };
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  uint8_t status = 0;
  bool ok = rtcWriteRegs(REG_TIME, r, sizeof(r)) && rtcReadRegs(REG_STATUS, &status, 1);
  if (ok) {
    status &= ~STATUS_OSF;
    ok = rtcWriteRegs(REG_STATUS, &status, 1);
  }
  i2cReportResult(ok);
  i2cUnlock();
  return ok;
}

static bool probeRtc() {
  bool found = false;
  if (i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    found = i2cProbe(I2C_ADDR_RTC);
    if (found) {
      // Oscillator on battery, square wave off, no alarms.
      uint8_t control = 0x04;
      rtcWriteRegs(REG_CONTROL, &control, 1);
    }
    i2cUnlock();
  }
  s_rtcPresent = found;
  return found;
}

bool clockInit() {
  s_lastProbeMs = millis();
  if (!probeRtc()) {
    LOGE("clock", "DS3231 not found");
    return false;
  }
  time_t utc;
  if (!rtcRead(utc)) {
    LOGW("clock", "RTC time is not set (battery or first start)");
    return false;
  }
  setSystemTime(utc);
  s_timeValid = true;
  s_lastResyncMs = millis();
  LOGI("clock", "time from RTC: %lu", (unsigned long)utc);
  return true;
}

bool clockRtcPresent() { return s_rtcPresent; }

bool clockTimeValid() { return s_timeValid; }

void clockSetTime(time_t utc) {
  if (utc < MIN_VALID_EPOCH) {
    return;
  }
  setSystemTime(utc);
  s_timeValid = true;
  s_rtcWritePending = true;
}

void clockOnNtpSync() {
  s_timeValid = true;
  s_rtcWritePending = true;
}

void clockService() {
  if (!s_rtcPresent) {
    // Module connected after start: take its time, or give it ours if ours is already set.
    if (millis() - s_lastProbeMs < MODULE_REPROBE_MS) {
      return;
    }
    s_lastProbeMs = millis();
    if (!probeRtc()) {
      return;
    }
    LOGI("clock", "DS3231 found");
    time_t utc;
    if (s_timeValid) {
      s_rtcWritePending = true;
    } else if (rtcRead(utc)) {
      setSystemTime(utc);
      s_timeValid = true;
      s_lastResyncMs = millis();
    }
  }
  if (s_rtcWritePending) {
    s_rtcWritePending = false;
    if (rtcWrite(time(nullptr))) {
      LOGI("clock", "RTC updated");
      s_lastResyncMs = millis();
    } else {
      LOGE("clock", "RTC write failed");
    }
    return;
  }
  if (millis() - s_lastResyncMs < CLOCK_RESYNC_PERIOD_MS) {
    return;
  }
  s_lastResyncMs = millis();
  time_t utc;
  if (rtcRead(utc)) {
    if (llabs(static_cast<long long>(utc - time(nullptr))) > 1) {
      setSystemTime(utc);
    }
    s_timeValid = true;
  }
}

void clockToLocal(time_t utc, struct tm &out) {
  time_t local = utc + static_cast<time_t>(g_settings.tzOffsetMin) * 60;
  gmtime_r(&local, &out);
}
