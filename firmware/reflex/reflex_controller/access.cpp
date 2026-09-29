#include "access.h"

#include <esp_task_wdt.h>

#include "app_log.h"
#include "card_db.h"
#include "doors.h"
#include "event_log.h"
#include "hw_config.h"
#include "rtc_clock.h"
#include "wiegand.h"

struct LastCard {
  uint8_t uid[UID_LEN];
  uint32_t atMs;
  bool valid;
};

static void handleFrame(uint8_t reader, const WiegandFrame &frame, LastCard &last, uint32_t nowMs) {
  if (frame.bits != 0xFF && frame.bits < WIEGAND_MIN_BITS) {
    return;  // noise on the line or a keypad key
  }
  uint8_t uid[UID_LEN] = {0};
  if (!wiegandDecode(frame, uid)) {
    // Bit count tells which format the reader sends (only 26 and 34 are supported).
    LOGW("access", "door %u: bad frame, %u bits, raw 0x%llX", reader + 1, frame.bits,
         (unsigned long long)frame.data);
    eventEmit(EVT_ACCESS_DENIED, reader, nullptr, DENY_BAD_FRAME);
    return;
  }
  // Some readers repeat the frame while the card stays in the field.
  if (last.valid && memcmp(last.uid, uid, UID_LEN) == 0 && nowMs - last.atMs < CARD_REPEAT_SUPPRESS_MS) {
    return;
  }
  memcpy(last.uid, uid, UID_LEN);
  last.atMs = nowMs;
  last.valid = true;

  // The decision itself is printed by the storage task together with the event id.
  DenyReason reason = cardDbCheck(uid, reader, clockTimeValid(), time(nullptr));
  if (reason == DENY_NONE) {
    doorsUnlock(reader);
    eventEmit(EVT_ACCESS_GRANTED, reader, uid);
  } else {
    eventEmit(EVT_ACCESS_DENIED, reader, uid, reason);
  }
}

void wiegandTask(void *) {
  esp_task_wdt_add(nullptr);
  LastCard last[DOOR_COUNT] = {};
  TickType_t lastWake = xTaskGetTickCount();
  for (;;) {
    esp_task_wdt_reset();
    uint32_t now = millis();
    for (uint8_t r = 0; r < DOOR_COUNT; r++) {
      WiegandFrame frame;
      if (wiegandPoll(r, now, frame)) {
        handleFrame(r, frame, last[r], now);
      }
    }
    vTaskDelayUntil(&lastWake, pdMS_TO_TICKS(WIEGAND_POLL_MS));
  }
}
