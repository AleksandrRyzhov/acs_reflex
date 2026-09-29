// Supervisor: I2C mutex watchdog, soft watchdog for the network task, clock housekeeping,
// controlled reboot.
//
// Access-critical tasks (Wiegand, inputs, storage) and the supervisor are on the hardware
// Task Watchdog with a 10 s timeout. The network task is watched by a soft heartbeat with a
// 60 s limit instead: TLS handshakes and writes to a dead socket legitimately block for
// seconds, and a slow server must not reboot the door controller.
#pragma once

#include <Arduino.h>

void systemWatchdogInit();
void systemHeartbeatNetwork();
void systemRestart(const char *reason);
void supervisorTask(void *arg);
