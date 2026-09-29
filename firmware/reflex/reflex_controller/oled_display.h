// SSD1315 128x64 status screen (for an SSD1306 panel swap the U8g2 constructor in the .cpp).
#pragma once

#include "hw_config.h"

// The display is optional: if it is missing at start, the task keeps probing for it.
bool displayInit();
void displayTask(void *arg);
bool displayPresent();

// Called by the storage task for every stored event: shows it and wakes the screen.
void displayNotifyEvent(const Event &ev);
