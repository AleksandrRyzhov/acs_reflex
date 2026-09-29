// Serial logging. Never log MQTT passwords or payloads with card data at info level.
#pragma once

#include <Arduino.h>

#define LOG_LINE(level, tag, fmt, ...) \
  Serial.printf("[%8lu] %c %-7s " fmt "\n", (unsigned long)millis(), level, tag, ##__VA_ARGS__)

#define LOGI(tag, fmt, ...) LOG_LINE('I', tag, fmt, ##__VA_ARGS__)
#define LOGW(tag, fmt, ...) LOG_LINE('W', tag, fmt, ##__VA_ARGS__)
#define LOGE(tag, fmt, ...) LOG_LINE('E', tag, fmt, ##__VA_ARGS__)
