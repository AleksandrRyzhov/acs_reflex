# identify router (В27, В31): no credentials
- TCP 443: open in 6 ms
- TCP 80: open in 1 ms

## https

- `GET /SDK/activateStatus` → TypeError in 151 ms, 0 bytes
- `GET /ISAPI/System/deviceInfo` → TypeError in 131 ms, 0 bytes
- `GET /ISAPI/Security/extern/capabilities` → TypeError in 131 ms, 0 bytes
- `GET /SDK/language` → TypeError in 133 ms, 0 bytes
- `GET /` → 302 in 132 ms, text/html, 119 bytes, Server `Boa/0.93.15`, Location `/admin/login.asp`, title `302 Moved Temporarily`

## http

- `GET /SDK/activateStatus` → TypeError in 3 ms, 0 bytes
- `GET /ISAPI/System/deviceInfo` → TypeError in 2 ms, 0 bytes
- `GET /ISAPI/Security/extern/capabilities` → TypeError in 2 ms, 0 bytes
- `GET /SDK/language` → TypeError in 2 ms, 0 bytes
- `GET /` → 302 in 3 ms, text/html, 119 bytes, Server `Boa/0.93.15`, Location `/admin/login.asp`, title `302 Moved Temporarily`

- total: 700 ms
