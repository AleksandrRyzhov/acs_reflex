// All texts shown on the OLED (UTF-8). The screen fits 21 characters per line.
#pragma once

namespace oled_text {

constexpr const char *NET_NO_ETH = "Сеть: нет W5500";
constexpr const char *NET_NO_LINK = "Сеть: нет кабеля";
constexpr const char *NET_NO_IP = "Сеть: запуск";
constexpr const char *IP_PREFIX = "IP ";

constexpr const char *SERVER_ONLINE = "Сервер: на связи";
constexpr const char *SERVER_SYNCING = "Сервер: отправка";
constexpr const char *SERVER_CONNECTING = "Сервер: нет связи";
constexpr const char *SERVER_NOT_CONFIGURED = "Сервер: не задан";
constexpr const char *SERVER_OFFLINE = "Сервер: -";

constexpr const char *TIME_NOT_SET = "Время не задано!";

constexpr const char *COUNTERS_FMT = "Карт %lu Неотпр %lu";

constexpr const char *WARN_NO_SD = "! Нет SD-карты";
constexpr const char *WARN_NO_INPUTS = "! Нет связи с входами";
constexpr const char *WARN_DOOR_ALARM_FMT = "! Дверь %d: тревога";

constexpr const char *DOOR_PREFIX_FMT = "Д%d ";
constexpr const char *NO_EVENTS = "Событий нет";

inline const char *eventName(uint8_t type) {
  switch (type) {
    case 0: return "проход";
    case 1: return "отказ";
    case 2: return "кнопка";
    case 3: return "ВЗЛОМ";
    case 4: return "не закрыта";
    case 5: return "открыта";
    case 6: return "закрыта";
    case 7: return "удалённо";
    case 8: return "запуск";
    default: return "?";
  }
}

}  // namespace oled_text
