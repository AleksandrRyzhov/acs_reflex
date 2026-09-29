// System clock backed by DS3231. All code reads time via time(nullptr); the RTC is only
// touched at boot, on hourly resync and after the time is set from the network.
#pragma once

#include <Arduino.h>
#include <time.h>

bool clockInit();
bool clockRtcPresent();
bool clockTimeValid();

// Time from the server or NTP (UTC). Sets the system clock now; the RTC write is done
// later by clockService() from the supervisor task.
void clockSetTime(time_t utc);
void clockOnNtpSync();

// Periodic housekeeping: pending RTC write, hourly resync of the system clock from the RTC.
void clockService();

// UTC -> broken-down local time using the configured fixed offset (no DST).
void clockToLocal(time_t utc, struct tm &out);
