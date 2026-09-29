#include "doors.h"

#include <esp_task_wdt.h>

#include "app_log.h"
#include "app_settings.h"
#include "event_log.h"
#include "io_expander.h"

struct Debounced {
  bool stable;
  bool candidate;
  uint8_t count;
};

struct Door {
  bool unlocked;
  uint32_t unlockUntil;
  uint32_t relockedAt;
  bool open;
  uint32_t openedAt;
  bool openedWhileUnlocked;
  bool tooLongReported;
  bool alarm;
  Debounced contact;  // true = door open
  Debounced button;   // true = pressed
};

static Door s_doors[DOOR_COUNT];
static SemaphoreHandle_t s_mutex = nullptr;
static uint8_t s_relayByte = 0xFF;  // active LOW: all relays off
static uint32_t s_lastRelayWriteMs = 0;
static uint8_t s_readFailures = 0;
static volatile bool s_inputsOk = false;
static volatile bool s_relaysOk = false;
static bool s_baselined = false;  // inputs have been read at least once

static constexpr uint8_t INPUT_FAILURES_BEFORE_ALARM = 3;

static bool contactOpen(uint8_t inputs, int door) {
  if (!(g_settings.contactMask & (1 << door))) {
    return false;
  }
  bool high = inputs & (1 << (PCF_CONTACT_BIT0 + door));
  return g_settings.contactClosedLow ? high : !high;
}

static bool buttonPressed(uint8_t inputs, int door) {
  if (!(g_settings.buttonMask & (1 << door))) {
    return false;
  }
  return !(inputs & (1 << (PCF_BUTTON_BIT0 + door)));
}

// Returns true when the debounced state changed.
static bool debounce(Debounced &d, bool raw) {
  if (raw != d.candidate) {
    d.candidate = raw;
    d.count = 1;
    return false;
  }
  if (d.count < DEBOUNCE_SAMPLES) {
    d.count++;
  }
  if (d.count >= DEBOUNCE_SAMPLES && d.stable != raw) {
    d.stable = raw;
    return true;
  }
  return false;
}

// --- The functions below run with s_mutex held -------------------------------------

// Also serves hot-plug: the relay module rewritten every second picks up the current state
// as soon as it is connected.
static void writeRelays(uint32_t now) {
  bool ok = pcfWrite(I2C_ADDR_PCF_RELAYS, s_relayByte);
  // Log only transitions.
  if (ok != s_relaysOk) {
    if (ok) {
      LOGI("doors", "relays PCF8574 (0x21) responding");
    } else {
      LOGE("doors", "relays PCF8574 (0x21) not responding");
    }
    s_relaysOk = ok;
  }
  s_lastRelayWriteMs = now;
}

// Takes the current input state as the starting point without generating events.
static void baselineInputs(uint8_t inputs, uint32_t now) {
  for (int i = 0; i < DOOR_COUNT; i++) {
    Door &d = s_doors[i];
    bool open = contactOpen(inputs, i);
    bool pressed = buttonPressed(inputs, i);
    d.contact = {open, open, DEBOUNCE_SAMPLES};
    d.button = {pressed, pressed, DEBOUNCE_SAMPLES};
    d.open = open;
    d.openedAt = now;
    d.tooLongReported = false;
  }
  s_baselined = true;
  s_inputsOk = true;
}

static void unlockLocked(int i, uint32_t now) {
  Door &d = s_doors[i];
  d.unlocked = true;
  d.unlockUntil = now + g_settings.unlockMs[i];
  d.openedWhileUnlocked = false;
  s_relayByte &= ~(1 << i);
  writeRelays(now);
}

static void relockLocked(int i, uint32_t now) {
  Door &d = s_doors[i];
  d.unlocked = false;
  d.relockedAt = now;
  s_relayByte |= 1 << i;
  writeRelays(now);
}

static void onDoorOpened(int i, uint32_t now) {
  Door &d = s_doors[i];
  d.open = true;
  d.openedAt = now;
  d.tooLongReported = false;
  bool expected = d.unlocked || now - d.relockedAt < FORCED_GRACE_MS;
  if (expected) {
    d.openedWhileUnlocked = d.unlocked;
    eventEmit(EVT_DOOR_OPENED, i);
  } else {
    d.alarm = true;
    LOGW("doors", "door %d forced", i + 1);
    eventEmit(EVT_DOOR_FORCED, i);
  }
}

static void onDoorClosed(int i, uint32_t now) {
  Door &d = s_doors[i];
  d.open = false;
  d.alarm = false;
  eventEmit(EVT_DOOR_CLOSED, i);
  if (d.unlocked && d.openedWhileUnlocked && g_settings.relockOnClose) {
    relockLocked(i, now);
  }
}

static void processInputs(uint8_t inputs, uint32_t now) {
  for (int i = 0; i < DOOR_COUNT; i++) {
    Door &d = s_doors[i];
    if (debounce(d.button, buttonPressed(inputs, i)) && d.button.stable) {
      unlockLocked(i, now);
      eventEmit(EVT_BUTTON_EXIT, i);
    }
    if (debounce(d.contact, contactOpen(inputs, i))) {
      if (d.contact.stable) {
        onDoorOpened(i, now);
      } else {
        onDoorClosed(i, now);
      }
    }
  }
}

static void processTimers(uint32_t now) {
  for (int i = 0; i < DOOR_COUNT; i++) {
    Door &d = s_doors[i];
    if (d.unlocked && static_cast<int32_t>(now - d.unlockUntil) >= 0) {
      relockLocked(i, now);
    }
    if (d.open && !d.tooLongReported && now - d.openedAt >= g_settings.openTooLongMs[i]) {
      d.tooLongReported = true;
      d.alarm = true;
      eventEmit(EVT_DOOR_OPEN_TOO_LONG, i);
    }
  }
  if (now - s_lastRelayWriteMs >= RELAY_REFRESH_MS) {
    writeRelays(now);
  }
}

// -------------------------------------------------------------------------------------

void doorsEarlyInit() {
  s_relayByte = 0xFF;
  s_relaysOk = pcfWrite(I2C_ADDR_PCF_RELAYS, s_relayByte);
  if (!s_relaysOk) {
    LOGE("doors", "relays PCF8574 (0x21) not responding: doors cannot be released until it appears");
  }
  // Quasi-bidirectional pins must be HIGH to work as inputs (also their power-on state,
  // so a module connected later works without this write).
  pcfWrite(I2C_ADDR_PCF_INPUTS, 0xFF);
}

void doorsInit() {
  s_mutex = xSemaphoreCreateMutex();
  uint8_t inputs = 0xFF;
  uint32_t now = millis();
  for (int i = 0; i < DOOR_COUNT; i++) {
    s_doors[i] = {};
    s_doors[i].relockedAt = now;
  }
  s_lastRelayWriteMs = now;
  if (pcfRead(I2C_ADDR_PCF_INPUTS, inputs)) {
    baselineInputs(inputs, now);
  } else {
    LOGE("doors", "inputs PCF8574 (0x20) not responding: door contacts and exit buttons disabled until it appears");
  }
}

void doorsUnlock(uint8_t door) {
  if (door >= DOOR_COUNT) {
    return;
  }
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  unlockLocked(door, millis());
  xSemaphoreGive(s_mutex);
}

void inputsTask(void *) {
  esp_task_wdt_add(nullptr);
  TickType_t lastWake = xTaskGetTickCount();
  for (;;) {
    esp_task_wdt_reset();
    uint8_t inputs = 0xFF;
    bool ok = pcfRead(I2C_ADDR_PCF_INPUTS, inputs);
    uint32_t now = millis();
    xSemaphoreTake(s_mutex, portMAX_DELAY);
    if (ok) {
      s_readFailures = 0;
      if (!s_baselined) {
        // Module connected after start: take its state as is, without events.
        LOGI("doors", "inputs PCF8574 (0x20) found");
        baselineInputs(inputs, now);
      } else {
        if (!s_inputsOk) {
          LOGI("doors", "inputs PCF8574 (0x20) responding again");
          s_inputsOk = true;
        }
        processInputs(inputs, now);
      }
    } else if (s_inputsOk && ++s_readFailures >= INPUT_FAILURES_BEFORE_ALARM) {
      // Keep the last known state: a flaky bus must not produce fake door events.
      s_inputsOk = false;
      LOGE("doors", "inputs PCF8574 (0x20) not responding");
    }
    processTimers(now);
    xSemaphoreGive(s_mutex);

    vTaskDelayUntil(&lastWake, pdMS_TO_TICKS(INPUT_POLL_MS));
  }
}

void doorsSnapshot(DoorStatus out[DOOR_COUNT]) {
  xSemaphoreTake(s_mutex, portMAX_DELAY);
  for (int i = 0; i < DOOR_COUNT; i++) {
    out[i].unlocked = s_doors[i].unlocked;
    out[i].open = s_doors[i].open;
    out[i].alarm = s_doors[i].alarm;
  }
  xSemaphoreGive(s_mutex);
}

bool doorsInputsOk() { return s_inputsOk; }

bool doorsRelaysOk() { return s_relaysOk; }
