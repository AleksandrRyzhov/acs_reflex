// Local web interface: network, server, time and door settings, door test, recent events.
//
// Available only while there is no connection to the server (not configured or
// unreachable); once the controller is online it is managed by the server and port 80 is
// closed. Protected by HTTP Basic auth (user "admin"), plain HTTP: use it on the
// installation network only.
#pragma once

void webTask(void *arg);
