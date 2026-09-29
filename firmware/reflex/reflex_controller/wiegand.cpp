#include "wiegand.h"

#include <driver/gpio.h>

#include "app_log.h"

struct IsrState {
  volatile uint32_t hi;
  volatile uint32_t lo;
  volatile uint8_t bits;
  volatile bool overflow;
};

struct PollState {
  uint8_t lastBits;
  uint32_t lastChangeMs;
};

static IsrState s_isr[DOOR_COUNT];
static PollState s_poll[DOOR_COUNT];
static portMUX_TYPE s_mux = portMUX_INITIALIZER_UNLOCKED;

// 64-bit shift done on two words: a 64-bit shift may compile into a libgcc call in flash.
static inline void IRAM_ATTR pushBit(IsrState *r, uint32_t bit) {
  portENTER_CRITICAL_ISR(&s_mux);
  if (r->bits < 64) {
    r->hi = (r->hi << 1) | (r->lo >> 31);
    r->lo = (r->lo << 1) | bit;
    r->bits = r->bits + 1;
  } else {
    r->overflow = true;
  }
  portEXIT_CRITICAL_ISR(&s_mux);
}

static void IRAM_ATTR isrData0(void *arg) { pushBit(static_cast<IsrState *>(arg), 0); }
static void IRAM_ATTR isrData1(void *arg) { pushBit(static_cast<IsrState *>(arg), 1); }

static bool setupPin(int pin, gpio_isr_t handler, void *arg) {
  gpio_config_t cfg = {};
  cfg.pin_bit_mask = 1ULL << pin;
  cfg.mode = GPIO_MODE_INPUT;
  // GPIO34..39 have no internal pull-ups; the divider from the reader drives the line anyway.
  cfg.pull_up_en = pin < 34 ? GPIO_PULLUP_ENABLE : GPIO_PULLUP_DISABLE;
  cfg.pull_down_en = GPIO_PULLDOWN_DISABLE;
  cfg.intr_type = GPIO_INTR_NEGEDGE;
  if (gpio_config(&cfg) != ESP_OK) {
    return false;
  }
  return gpio_isr_handler_add(static_cast<gpio_num_t>(pin), handler, arg) == ESP_OK;
}

bool wiegandInit() {
  esp_err_t err = gpio_install_isr_service(ESP_INTR_FLAG_IRAM);
  if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {
    LOGE("wiegand", "ISR service install failed: %d", err);
    return false;
  }
  if (err == ESP_ERR_INVALID_STATE) {
    LOGW("wiegand", "ISR service was already installed: flash writes may drop card bits");
  }
  bool ok = true;
  for (int i = 0; i < DOOR_COUNT; i++) {
    memset((void *)&s_isr[i], 0, sizeof(IsrState));
    s_poll[i] = {};
    ok &= setupPin(PIN_WIEGAND_D0[i], isrData0, &s_isr[i]);
    ok &= setupPin(PIN_WIEGAND_D1[i], isrData1, &s_isr[i]);
  }
  if (!ok) {
    LOGE("wiegand", "pin setup failed");
  }
  return ok;
}

bool wiegandPoll(uint8_t reader, uint32_t nowMs, WiegandFrame &out) {
  IsrState &r = s_isr[reader];
  PollState &p = s_poll[reader];

  portENTER_CRITICAL(&s_mux);
  uint8_t bits = r.bits;
  bool overflow = r.overflow;
  portEXIT_CRITICAL(&s_mux);

  if (bits == 0 && !overflow) {
    p.lastBits = 0;
    return false;
  }
  if (bits != p.lastBits) {
    p.lastBits = bits;
    p.lastChangeMs = nowMs;
    return false;
  }
  if (nowMs - p.lastChangeMs < WIEGAND_FRAME_GAP_MS) {
    return false;
  }

  portENTER_CRITICAL(&s_mux);
  // A new pulse may have arrived since the check above: then the frame is not finished.
  if (r.bits != bits) {
    portEXIT_CRITICAL(&s_mux);
    return false;
  }
  out.data = (static_cast<uint64_t>(r.hi) << 32) | r.lo;
  out.bits = r.overflow ? 0xFF : r.bits;
  r.hi = 0;
  r.lo = 0;
  r.bits = 0;
  r.overflow = false;
  portEXIT_CRITICAL(&s_mux);

  p.lastBits = 0;
  return true;
}

static bool evenParity(uint64_t v) { return (__builtin_popcountll(v) & 1) == 0; }

bool wiegandDecode(const WiegandFrame &frame, uint8_t uid[UID_LEN]) {
  uint64_t payload;
  if (frame.bits == 26) {
    // P(even over bits 25..13) + 24 data bits + P(odd over bits 12..0)
    if (!evenParity((frame.data >> 13) & 0x1FFF) || evenParity(frame.data & 0x1FFF)) {
      return false;
    }
    payload = (frame.data >> 1) & 0xFFFFFF;
  } else if (frame.bits == 34) {
    // P(even over bits 33..17) + 32 data bits + P(odd over bits 16..0)
    if (!evenParity((frame.data >> 17) & 0x1FFFF) || evenParity(frame.data & 0x1FFFF)) {
      return false;
    }
    payload = (frame.data >> 1) & 0xFFFFFFFFULL;
  } else {
    return false;
  }
  for (int i = UID_LEN - 1; i >= 0; i--) {
    uid[i] = payload & 0xFF;
    payload >>= 8;
  }
  return true;
}
