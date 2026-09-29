#include "oled_display.h"

#include <U8g2lib.h>

#include "app_log.h"
#include "app_settings.h"
#include "card_db.h"
#include "doors.h"
#include "event_log.h"
#include "i2c_bus.h"
#include "mqtt_link.h"
#include "oled_texts.h"
#include "rtc_clock.h"

// Page-buffer mode (128 bytes): each nextPage() sends one 8-pixel row, so the I2C mutex is
// held for about 12 ms at a time instead of ~100 ms for a full frame at 100 kHz.
static U8G2_SSD1315_128X64_NONAME_1_HW_I2C s_oled(U8G2_R0, U8X8_PIN_NONE);

static bool s_present = false;
static bool s_sleeping = false;
static uint32_t s_lastActivityMs = 0;

static portMUX_TYPE s_eventMux = portMUX_INITIALIZER_UNLOCKED;
static Event s_lastEvent;
static bool s_hasEvent = false;
static volatile bool s_wake = false;

struct Screen {
  char lines[5][40];
};

static void formatHm(uint32_t ts, char *out, size_t size) {
  struct tm t;
  clockToLocal(ts, t);
  snprintf(out, size, "%02d:%02d", t.tm_hour, t.tm_min);
}

static void buildScreen(Screen &s) {
  NetState net = networkState();
  // The address is static and always shown: it is what the installer types in the browser.
  snprintf(s.lines[0], sizeof(s.lines[0]), "%s%s", oled_text::IP_PREFIX, g_settings.ip.toString().c_str());

  const char *server = oled_text::SERVER_OFFLINE;
  switch (net) {
    case NET_NO_ETH: server = oled_text::NET_NO_ETH; break;
    case NET_NO_LINK: server = oled_text::NET_NO_LINK; break;
    case NET_NO_IP: server = oled_text::NET_NO_IP; break;
    case NET_ONLINE: server = oled_text::SERVER_ONLINE; break;
    case NET_SYNCING: server = oled_text::SERVER_SYNCING; break;
    case NET_CONNECTING: server = oled_text::SERVER_CONNECTING; break;
    case NET_NOT_CONFIGURED: server = oled_text::SERVER_NOT_CONFIGURED; break;
    default: break;
  }
  strlcpy(s.lines[1], server, sizeof(s.lines[1]));

  if (clockTimeValid()) {
    struct tm t;
    clockToLocal(time(nullptr), t);
    snprintf(s.lines[2], sizeof(s.lines[2]), "%02d.%02d.%04d %02d:%02d:%02d", t.tm_mday, t.tm_mon + 1,
             t.tm_year + 1900, t.tm_hour, t.tm_min, t.tm_sec);
  } else {
    strlcpy(s.lines[2], oled_text::TIME_NOT_SET, sizeof(s.lines[2]));
  }

  EventLogStats ev = eventLogStats();
  snprintf(s.lines[3], sizeof(s.lines[3]), oled_text::COUNTERS_FMT, (unsigned long)cardDbInfo().cardCount,
           (unsigned long)(ev.lastId - ev.ackedId));

  // Last line: a standing problem wins over the last event.
  DoorStatus doors[DOOR_COUNT];
  doorsSnapshot(doors);
  int alarmDoor = -1;
  for (int i = 0; i < DOOR_COUNT; i++) {
    if (doors[i].alarm) {
      alarmDoor = i;
      break;
    }
  }
  if (alarmDoor >= 0) {
    snprintf(s.lines[4], sizeof(s.lines[4]), oled_text::WARN_DOOR_ALARM_FMT, alarmDoor + 1);
  } else if (!doorsInputsOk()) {
    strlcpy(s.lines[4], oled_text::WARN_NO_INPUTS, sizeof(s.lines[4]));
  } else if (!ev.persistent) {
    strlcpy(s.lines[4], oled_text::WARN_NO_SD, sizeof(s.lines[4]));
  } else {
    Event last;
    bool has;
    portENTER_CRITICAL(&s_eventMux);
    last = s_lastEvent;
    has = s_hasEvent;
    portEXIT_CRITICAL(&s_eventMux);
    if (!has) {
      strlcpy(s.lines[4], oled_text::NO_EVENTS, sizeof(s.lines[4]));
    } else {
      char door[8] = "";
      if (last.doorId != DOOR_NONE) {
        snprintf(door, sizeof(door), oled_text::DOOR_PREFIX_FMT, last.doorId + 1);
      }
      char hm[8];
      formatHm(last.timestamp, hm, sizeof(hm));
      snprintf(s.lines[4], sizeof(s.lines[4]), "%s%s %s", door, oled_text::eventName(last.eventType), hm);
    }
  }
}

static bool setPowerSave(bool on) {
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  s_oled.setPowerSave(on ? 1 : 0);
  i2cUnlock();
  return true;
}

static void render(const Screen &s) {
  // Shift the picture by up to 2 px every minute against burn-in.
  uint8_t shift = (millis() / 60000) % 3;
  s_oled.firstPage();
  bool more;
  do {
    for (int i = 0; i < 5; i++) {
      s_oled.drawUTF8(shift, 11 + i * 12, s.lines[i]);
    }
    if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
      return;
    }
    more = s_oled.nextPage();
    i2cUnlock();
  } while (more);
}

bool displayInit() {
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  s_present = i2cProbe(I2C_ADDR_OLED);
  if (s_present) {
    s_oled.setI2CAddress(I2C_ADDR_OLED << 1);
    s_oled.setBusClock(I2C_FREQ_HZ);
    s_oled.begin();
    s_oled.setFont(u8g2_font_6x12_t_cyrillic);
    s_oled.setFontMode(1);
  }
  i2cUnlock();
  s_lastActivityMs = millis();
  return s_present;
}

void displayNotifyEvent(const Event &ev) {
  portENTER_CRITICAL(&s_eventMux);
  s_lastEvent = ev;
  s_hasEvent = true;
  portEXIT_CRITICAL(&s_eventMux);
  s_wake = true;
}

bool displayPresent() { return s_present; }

// The panel loses its configuration when unplugged, so it is re-initialised whenever it
// reappears on the bus.
static bool checkPresence(uint32_t now) {
  static uint32_t lastProbeMs = 0;
  if (!s_present) {
    if (now - lastProbeMs < MODULE_REPROBE_MS) {
      return false;
    }
    lastProbeMs = now;
    if (displayInit()) {
      LOGI("display", "OLED found");
      s_sleeping = false;
      return true;
    }
    return false;
  }
  if (!i2cLock(I2C_LOCK_TIMEOUT_MS)) {
    return false;
  }
  bool alive = i2cProbe(I2C_ADDR_OLED);
  i2cUnlock();
  if (!alive) {
    LOGW("display", "OLED disconnected");
    s_present = false;
    lastProbeMs = now;
  }
  return alive;
}

void displayTask(void *) {
  Screen screen;
  for (;;) {
    uint32_t now = millis();
    if (!checkPresence(now)) {
      vTaskDelay(pdMS_TO_TICKS(DISPLAY_REFRESH_MS));
      continue;
    }
    if (s_wake) {
      s_wake = false;
      s_lastActivityMs = now;
    }
    bool idle = now - s_lastActivityMs >= DISPLAY_SLEEP_MS;
    if (idle != s_sleeping && setPowerSave(idle)) {
      s_sleeping = idle;
    }
    if (!s_sleeping) {
      memset(&screen, 0, sizeof(screen));
      buildScreen(screen);
      render(screen);
    }
    vTaskDelay(pdMS_TO_TICKS(DISPLAY_REFRESH_MS));
  }
}
