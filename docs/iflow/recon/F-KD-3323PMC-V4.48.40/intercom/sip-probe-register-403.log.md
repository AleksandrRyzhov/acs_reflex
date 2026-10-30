# sip-probe register-403 (window 300 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: none — every call rings unanswered (`n`)
- answer 3 s after INVITE, the terminal hangs up
- REGISTER answered 403 from 0 s
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true

## Station

| t, s | what |
|---|---|
| 0.2 | terminal: registerStatus (start) → true |
| 0.5 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.5 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000e, cnonce=…, Expires 900 → 403 |
| 5.2 | terminal: registerStatus true → false |
| 121.1 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 121.1 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000f, cnonce=…, Expires 900 → 403 |
| 242.1 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 242.1 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000010, cnonce=…, Expires 900 → 403 |
