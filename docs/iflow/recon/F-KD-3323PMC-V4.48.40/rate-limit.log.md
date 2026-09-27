# rate-limit (40 sequential requests per rate, nonce reused)
- 2 req/s: refused at request 7 (3006 ms); body: `<?xml version="1.0" encoding="UTF-8"?> <userCheck version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"> <statusValue>401</statusValue> <statusString>Unauthorized</statusString> <isDefaultPasswor`
  - recovered after 5 s
