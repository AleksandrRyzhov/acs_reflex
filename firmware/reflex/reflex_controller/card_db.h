// Card and schedule database.
//
// Kept in RAM as a sorted array (binary search) and persisted to LittleFS in the internal
// flash, not on the SD card: if the SD card dies, the doors keep letting people in.
// 4000 cards take 36 KB of RAM.
//
// Only the network task modifies the database; any task may check access.
#pragma once

#include <Arduino.h>
#include <time.h>

#include "hw_config.h"

bool cardDbInit();

// 14 uppercase hex digits + NUL.
void cardUidToHex(const uint8_t uid[UID_LEN], char out[UID_LEN * 2 + 1]);

// Returns DENY_NONE if access is granted.
DenyReason cardDbCheck(const uint8_t uid[UID_LEN], uint8_t door, bool timeValid, time_t nowUtc);

struct CardDbInfo {
  uint32_t cardCount;
  uint32_t cardVersion;
  uint32_t scheduleCount;
  uint32_t scheduleVersion;
  bool syncInProgress;
};

CardDbInfo cardDbInfo();

// Full replacement, transferred in chunks: begin -> chunk(seq 0..N) -> commit.
bool cardSyncBegin(uint32_t version, uint32_t count, String &err);
bool cardSyncChunk(uint32_t seq, const Card *cards, size_t n, String &err);
bool cardSyncCommit(uint32_t version, String &err);
void cardSyncAbortIfStale(uint32_t nowMs);

// Single-card changes. They take effect immediately; the file is rewritten a few seconds
// after the last change so a burst of edits costs one flash write.
bool cardUpsert(const Card &card, uint32_t version, String &err);
bool cardDelete(const uint8_t uid[UID_LEN], uint32_t version, String &err);
void cardDbPersistIfDirty(uint32_t nowMs);

bool schedulesReplace(uint32_t version, const Schedule *items, size_t n, String &err);
