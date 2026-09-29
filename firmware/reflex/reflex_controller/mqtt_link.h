// Ethernet (W5500 via the ESP32 core's ETH driver, static IP only) and MQTT.
//
// State machine: NO_ETH -> NO_LINK -> CONNECTING -> ONLINE / SYNCING.
// The protocol is described in firmware/reflex/README.md.
#pragma once

#include <Arduino.h>
#include <IPAddress.h>

enum NetState : uint8_t {
  NET_NO_ETH,          // W5500 not found (retried periodically)
  NET_NO_LINK,         // no cable
  NET_NO_IP,           // link up, interface not configured yet
  NET_NOT_CONFIGURED,  // no MQTT server in settings
  NET_CONNECTING,
  NET_ONLINE,
  NET_SYNCING,  // online, sending a backlog of stored events
};

void networkInit();
void networkTask(void *arg);

NetState networkState();
bool networkServerOnline();
