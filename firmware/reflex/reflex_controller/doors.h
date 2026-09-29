// Door state machines: lock relays (PCF8574 #2), exit buttons and door contacts (PCF8574 #1).
//
// Relay ON = door released, for any lock type: a maglock is powered through the NC contact,
// an electric strike through the NO contact.
#pragma once

#include <Arduino.h>

#include "hw_config.h"

// Switches all relays off first thing at boot: PCF8574 keeps its outputs across an ESP32
// reset, so a door released before a crash would otherwise stay released.
void doorsEarlyInit();

// Reads the initial state of inputs (no events for the initial state).
void doorsInit();

// Releases the door for its configured unlock time. Safe to call from any task.
void doorsUnlock(uint8_t door);

void inputsTask(void *arg);

struct DoorStatus {
  bool unlocked;
  bool open;
  bool alarm;  // forced or held open too long, cleared when the door closes
};

void doorsSnapshot(DoorStatus out[DOOR_COUNT]);
// Module presence. Both modules may be connected after start: relays are rewritten every
// second, inputs are baselined on the first successful read.
bool doorsInputsOk();
bool doorsRelaysOk();
