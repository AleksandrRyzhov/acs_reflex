// Hardware pinout, timing constants and shared data structures.
#pragma once

#include <Arduino.h>

#define FW_VERSION "1.0.0"

// ---------------------------------------------------------------------------
// Pins
// ---------------------------------------------------------------------------

// SPI bus shared by W5500 and the microSD card.
constexpr int PIN_SPI_SCK = 18;
constexpr int PIN_SPI_MISO = 19;
constexpr int PIN_SPI_MOSI = 23;
constexpr int PIN_CS_W5500 = 5;
constexpr int PIN_CS_SD = 15;
// W5500 hardware reset (-1 if not wired). INT is not used: the driver polls the chip.
constexpr int PIN_W5500_RST = 4;
constexpr int PIN_W5500_INT = -1;

// I2C bus: DS3231 (0x68), PCF8574 inputs (0x20), PCF8574 relays (0x21), OLED (0x3C).
constexpr int PIN_I2C_SDA = 21;
constexpr int PIN_I2C_SCL = 22;
// PCF8574 is specified for 100 kHz only.
constexpr uint32_t I2C_FREQ_HZ = 100000;

constexpr uint8_t I2C_ADDR_RTC = 0x68;
constexpr uint8_t I2C_ADDR_PCF_INPUTS = 0x20;
constexpr uint8_t I2C_ADDR_PCF_RELAYS = 0x21;
constexpr uint8_t I2C_ADDR_OLED = 0x3C;

// Wiegand readers. GPIO12 is a boot strapping pin (flash voltage select) and must not be
// held high at reset, so reader 1 D1 lives on GPIO16 instead.
constexpr int DOOR_COUNT = 4;
constexpr int PIN_WIEGAND_D0[DOOR_COUNT] = {13, 27, 25, 32};
constexpr int PIN_WIEGAND_D1[DOOR_COUNT] = {16, 26, 33, 34};

// PCF8574 #1 (inputs): P0..P3 exit buttons of doors 1..4, P4..P7 door contacts of doors 1..4.
constexpr uint8_t PCF_BUTTON_BIT0 = 0;
constexpr uint8_t PCF_CONTACT_BIT0 = 4;
// PCF8574 #2 (relays): P0..P3 relays of doors 1..4, active LOW.

// BOOT button of the DevKit: held for FACTORY_RESET_HOLD_MS after start = factory reset.
constexpr int PIN_FACTORY_RESET = 0;
constexpr uint32_t FACTORY_RESET_HOLD_MS = 10000;

// ---------------------------------------------------------------------------
// Timing and sizes
// ---------------------------------------------------------------------------

constexpr uint32_t WIEGAND_FRAME_GAP_MS = 25;
constexpr uint32_t WIEGAND_POLL_MS = 5;
constexpr uint8_t WIEGAND_MIN_BITS = 16;           // shorter frames are noise or keypad keys
constexpr uint32_t CARD_REPEAT_SUPPRESS_MS = 1500; // same card on the same reader

constexpr uint32_t INPUT_POLL_MS = 10;
constexpr uint8_t DEBOUNCE_SAMPLES = 5;            // 5 x 10 ms = 50 ms
constexpr uint32_t RELAY_REFRESH_MS = 1000;        // rewrite relay state in case PCF8574 glitched
constexpr uint32_t FORCED_GRACE_MS = 1500;         // door may still move right after relock

constexpr uint32_t DEFAULT_UNLOCK_MS = 5000;
constexpr uint32_t DEFAULT_OPEN_TOO_LONG_MS = 30000;

constexpr uint32_t I2C_LOCK_TIMEOUT_MS = 1000;
constexpr uint32_t I2C_MUTEX_WATCHDOG_MS = 2000;   // mutex held longer => reboot
constexpr uint16_t I2C_TRANSACTION_TIMEOUT_MS = 50;
constexpr uint8_t I2C_ERRORS_BEFORE_RECOVERY = 5;

constexpr uint32_t TWDT_TIMEOUT_MS = 10000;

constexpr size_t EVENT_QUEUE_LEN = 100;
constexpr uint32_t EVENT_LOG_CAPACITY = 65536;     // records on SD, 32 bytes each (2 MB)
constexpr size_t EVENT_RAM_CAPACITY = 256;         // fallback ring when SD is missing
constexpr uint32_t EVENT_LOG_CHECKPOINT_MS = 5000;

constexpr size_t MAX_CARDS = 4000;
constexpr size_t MAX_SCHEDULE_ENTRIES = 512;
constexpr uint8_t SCHEDULE_ALWAYS = 0;             // scheduleId 0 = no time restriction
constexpr uint32_t CARD_PERSIST_DELAY_MS = 3000;
constexpr uint32_t CARD_SYNC_STALE_MS = 60000;

constexpr size_t MQTT_BUFFER_SIZE = 4096;
constexpr uint16_t MQTT_KEEPALIVE_S = 15;
constexpr uint16_t MQTT_SOCKET_TIMEOUT_S = 3;
constexpr size_t MQTT_BATCH_SIZE = 10;
constexpr uint32_t MQTT_BATCH_PAUSE_MS = 50;
constexpr uint32_t MQTT_MAX_INFLIGHT = 50;         // events sent but not yet acknowledged
constexpr uint32_t MQTT_ACK_TIMEOUT_MS = 10000;
constexpr uint32_t MQTT_STATUS_PERIOD_MS = 60000;
constexpr uint32_t MQTT_RECONNECT_MIN_MS = 2000;
constexpr uint32_t MQTT_RECONNECT_MAX_MS = 60000;

// Factory network settings: the controller is reachable here after a factory reset.
#define FACTORY_IP IPAddress(192, 168, 0, 115)
#define FACTORY_SUBNET IPAddress(255, 255, 255, 0)
#define FACTORY_GATEWAY IPAddress(192, 168, 0, 1)
#define FACTORY_ADMIN_PASSWORD "admin"

constexpr uint16_t WEB_PORT = 80;
constexpr uint8_t WEB_AUTH_MAX_FAILURES = 5;
constexpr uint32_t WEB_AUTH_LOCKOUT_MS = 60000;
constexpr size_t RECENT_EVENTS = 20;               // shown in the web interface

constexpr uint32_t ETH_RETRY_MS = 30000;            // W5500 missing at start
constexpr uint32_t MODULE_REPROBE_MS = 10000;       // OLED / RTC missing at start

constexpr uint32_t DISPLAY_REFRESH_MS = 1000;
constexpr uint32_t DISPLAY_SLEEP_MS = 5UL * 60UL * 1000UL;

constexpr uint32_t CLOCK_RESYNC_PERIOD_MS = 3600000;
constexpr time_t MIN_VALID_EPOCH = 1704067200;     // 2024-01-01

// ---------------------------------------------------------------------------
// Task layout
// ---------------------------------------------------------------------------

constexpr BaseType_t CORE_NET = 0;
constexpr BaseType_t CORE_ACCESS = 1;

constexpr UBaseType_t PRIO_WIEGAND = 6;
constexpr UBaseType_t PRIO_INPUTS = 5;
constexpr UBaseType_t PRIO_STORAGE = 5;
constexpr UBaseType_t PRIO_NETWORK = 3;
constexpr UBaseType_t PRIO_SUPERVISOR = 2;
constexpr UBaseType_t PRIO_WEB = 2;
constexpr UBaseType_t PRIO_DISPLAY = 1;

// ---------------------------------------------------------------------------
// Data structures
// ---------------------------------------------------------------------------

constexpr size_t UID_LEN = 7;

// uid: Wiegand payload without parity bits as a 7-byte big-endian number.
struct Card {
  uint8_t uid[UID_LEN];
  uint8_t scheduleId;  // 0 = always, 1..127 = schedule
  uint8_t accessMask;  // bit 0 = door 1 ... bit 3 = door 4
};
static_assert(sizeof(Card) == 9, "Card must stay packed");

// Several entries may share one id: the schedule allows access if any entry matches.
// endTime <= startTime means the interval crosses midnight.
struct Schedule {
  uint8_t id;
  uint8_t daysOfWeek;  // bit 0 = Monday ... bit 6 = Sunday
  uint16_t startTime;  // minutes from local midnight
  uint16_t endTime;    // minutes from local midnight, exclusive
};

enum EventType : uint8_t {
  EVT_ACCESS_GRANTED = 0,
  EVT_ACCESS_DENIED = 1,
  EVT_BUTTON_EXIT = 2,
  EVT_DOOR_FORCED = 3,
  EVT_DOOR_OPEN_TOO_LONG = 4,
  EVT_DOOR_OPENED = 5,
  EVT_DOOR_CLOSED = 6,
  EVT_REMOTE_OPEN = 7,
  EVT_CONTROLLER_START = 8,
};

enum DenyReason : uint8_t {
  DENY_NONE = 0,
  DENY_UNKNOWN_CARD = 1,
  DENY_NO_DOOR_ACCESS = 2,
  DENY_OUTSIDE_SCHEDULE = 3,
  DENY_TIME_NOT_SET = 4,
  DENY_BAD_FRAME = 5,
};

enum OpenSource : uint8_t {
  OPEN_BY_SERVER = 0,
  OPEN_BY_WEB = 1,
};

constexpr uint8_t DOOR_NONE = 0xFF;
constexpr uint8_t EVENT_FLAG_TIME_VALID = 0x01;

// Delivery state is not stored per event: the log keeps an "acknowledged up to id" pointer,
// so marking an event as sent never rewrites the record on the SD card.
struct Event {
  uint32_t id;         // assigned by the storage task, unique within the log epoch
  uint32_t timestamp;  // Unix time, UTC
  uint8_t uid[UID_LEN];
  uint8_t doorId;      // 0..3 or DOOR_NONE
  uint8_t eventType;   // EventType
  uint8_t reason;      // DenyReason for denials, esp_reset_reason() for EVT_CONTROLLER_START,
                       // OpenSource for EVT_REMOTE_OPEN
  uint8_t flags;       // EVENT_FLAG_*
};
