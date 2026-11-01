# identify terminal (В27, В31): no credentials
- TCP 443: open in 4 ms
- TCP 80: open in 1 ms

## https

- `GET /SDK/activateStatus` → 200 in 274 ms, application/xml, 167 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <ActivateStatus version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"> <Activated>true</Activated> </ActivateStatus > `
- `GET /ISAPI/System/deviceInfo` → 401 in 5 ms, application/xml, 235 bytes
  - Digest qop="auth", realm="DS-895384e2", nonce=<44 chars>, stale="false", opaque=<0 chars>, domain="::"
- `GET /ISAPI/Security/extern/capabilities` → 200 in 70 ms, application/xml, 849 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <externSecurityCap version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><RestAdminPassWord><isSupportWithSecurityQuestion>true</isSupportWithSecurityQuestion><isSupportWithSecurityEmail>true</isSupportWithSecurityEmail><isSupportCheckEmailSecurityCode>tru`
- `GET /SDK/language` → 200 in 72 ms, application/xml, 146 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <Language version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"> <type>russian</type> </Language> `
- `GET /` → 200 in 70 ms, text/html, 482 bytes

## http

- `GET /SDK/activateStatus` → 200 in 3 ms, application/xml, 167 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <ActivateStatus version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"> <Activated>true</Activated> </ActivateStatus > `
- `GET /ISAPI/System/deviceInfo` → 401 in 15 ms, application/xml, 235 bytes
  - Digest qop="auth", realm="DS-895384e2", nonce=<44 chars>, stale="false", opaque=<0 chars>, domain="::"
- `GET /ISAPI/Security/extern/capabilities` → 200 in 8 ms, application/xml, 849 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <externSecurityCap version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><RestAdminPassWord><isSupportWithSecurityQuestion>true</isSupportWithSecurityQuestion><isSupportWithSecurityEmail>true</isSupportWithSecurityEmail><isSupportCheckEmailSecurityCode>tru`
- `GET /SDK/language` → 200 in 3 ms, application/xml, 146 bytes
  - `<?xml version="1.0" encoding="UTF-8"?> <Language version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"> <type>russian</type> </Language> `
- `GET /` → 301 in 11 ms, text/html, 250 bytes, Location `https://192.168.0.125:443`, title `Moved Permanently`

- total: 544 ms
- terminal journal (AcsEvent total): before 6175, after 6175
