#pragma once

#include <stddef.h>
#include <stdint.h>

// CRC-32 (IEEE 802.3). Pass the previous result as `crc` to continue a running checksum.
uint32_t crc32Update(uint32_t crc, const void *data, size_t len);

inline uint32_t crc32Of(const void *data, size_t len) {
  return crc32Update(0, data, len);
}
