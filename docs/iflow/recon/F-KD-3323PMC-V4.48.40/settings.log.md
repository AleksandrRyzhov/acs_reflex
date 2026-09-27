# settings: time (В12) and door parameters (В14)

## Time

- device 2026-09-28T00:34:24+03:00, server 2026-09-27T21:32:37.411Z, zone `CST-3:00:00`
- time-set-offset: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - read back: 2026-09-28T00:32:37+03:00 CST-3:00:00
- time-set-no-offset: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - read back: 2026-09-28T00:32:37+03:00 CST-3:00:00
- time-set-Z: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - read back (sent UTC with Z): 2026-09-28T00:32:37+03:00 CST-3:00:00
- time-zone-plus2: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - read back after CST-2:00:00: 2026-09-27T23:32:37+02:00 CST-2:00:00
- time-zone-minus5: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - read back after CST+5:00:00: 2026-09-27T16:32:38-05:00 CST+5:00:00
  - event times while in CST+5: 2026-09-27T16:32:38-05:00, 2026-09-27T16:32:37-05:00, 2026-09-27T16:32:37-05:00
- time-restore: `PUT /ISAPI/System/time` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - restored: 2026-09-28T00:32:38+03:00 CST-3:00:00 (server 2026-09-27T21:32:38.918Z)

## Door parameters

- door-full-same: `PUT /ISAPI/AccessControl/Door/param/1` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
- door-partial: `PUT /ISAPI/AccessControl/Door/param/1` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - fields changed by partial PUT: openDuration
- door-restore: `PUT /ISAPI/AccessControl/Door/param/1` → 200 XML (application/xml) statusCode=1 subStatusCode=ok
  - restored identical: true
