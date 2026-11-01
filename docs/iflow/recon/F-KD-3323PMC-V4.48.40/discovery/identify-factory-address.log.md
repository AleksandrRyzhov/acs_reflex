# identify factory-address (В27, В31): no credentials
- TCP 443: timeout in 1004 ms
- TCP 80: timeout in 1001 ms

## https

- `GET /SDK/activateStatus` → TimeoutError in 2001 ms, 0 bytes
- `GET /ISAPI/System/deviceInfo` → TimeoutError in 2001 ms, 0 bytes
- `GET /ISAPI/Security/extern/capabilities` → TimeoutError in 2001 ms, 0 bytes
- `GET /SDK/language` → TimeoutError in 2001 ms, 0 bytes
- `GET /` → TimeoutError in 2001 ms, 0 bytes

## http

- `GET /SDK/activateStatus` → TimeoutError in 2001 ms, 0 bytes
- `GET /ISAPI/System/deviceInfo` → TimeoutError in 2001 ms, 0 bytes
- `GET /ISAPI/Security/extern/capabilities` → TimeoutError in 2001 ms, 0 bytes
- `GET /SDK/language` → TimeoutError in 2000 ms, 0 bytes
- `GET /` → TimeoutError in 2001 ms, 0 bytes

- total: 22016 ms
