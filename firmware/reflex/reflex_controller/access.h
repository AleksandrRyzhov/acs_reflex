// Access decisions: Wiegand frame -> card lookup -> schedule -> relay + event.
// Runs on core 1 and never waits for the network or the SD card.
#pragma once

void wiegandTask(void *arg);
