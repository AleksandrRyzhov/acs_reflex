// Wiegand 26/34 receiver for four readers.
//
// The ISRs run from IRAM and only shift bits in. A frame is complete when no new bit has
// arrived for WIEGAND_FRAME_GAP_MS; completion is detected by the Wiegand task polling
// wiegandPoll(), so the ISR does not need a timer at all.
#pragma once

#include <Arduino.h>

#include "hw_config.h"

struct WiegandFrame {
  uint8_t bits;      // 0xFF = overflow (more than 64 pulses)
  uint64_t data;     // received bits, first bit is the most significant
};

// Must run before ETH.begin(): it installs the GPIO ISR service with ESP_INTR_FLAG_IRAM so
// card pulses are not lost while flash is being written (NVS, LittleFS).
bool wiegandInit();

bool wiegandPoll(uint8_t reader, uint32_t nowMs, WiegandFrame &out);

// Checks parity and extracts the payload into a 7-byte big-endian uid.
bool wiegandDecode(const WiegandFrame &frame, uint8_t uid[UID_LEN]);
