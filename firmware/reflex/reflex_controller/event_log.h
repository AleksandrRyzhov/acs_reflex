// Event journal.
//
// Producers (Wiegand, inputs, network) call eventEmit(): it never blocks and only puts the
// event into a RAM queue. The storage task is the queue's single consumer: it assigns ids,
// writes records to a preallocated ring file on the SD card and wakes the network task,
// which reads unsent events back from the log. The SD card is the single source of truth.
//
// Delivery: the server acknowledges "saved everything up to id N" for the current epoch.
// The epoch is a random number generated when the log file is created; the server must
// deduplicate by (controllerId, epoch, id).
#pragma once

#include <Arduino.h>

#include "hw_config.h"

bool eventLogInit(bool sdAvailable);
void eventLogShutdown();  // flush the checkpoint and close the file before a planned reboot

bool eventEmit(EventType type, uint8_t door, const uint8_t *uid = nullptr, uint8_t reason = 0);

void storageTask(void *arg);

// Reads events with id >= fromId (never older than the acknowledged pointer).
// nextId receives the id to continue from; unreadable records are skipped.
size_t eventLogRead(uint32_t fromId, Event *out, size_t maxCount, uint32_t &nextId);

void eventLogAck(uint32_t epoch, uint32_t upToId);

struct EventLogStats {
  uint32_t epoch;
  uint32_t lastId;
  uint32_t ackedId;
  uint32_t lost;     // unsent events overwritten because the ring was full
  uint32_t dropped;  // events lost because the RAM queue was full
  bool persistent;   // false = SD missing or failed, events live in RAM only
};

EventLogStats eventLogStats();

// Last RECENT_EVENTS events, newest first (for the web interface). Returns the count.
size_t eventLogRecent(Event *out, size_t maxCount);

// Human-readable names for the serial log.
const char *eventTypeName(uint8_t type);
const char *denyReasonName(uint8_t reason);
