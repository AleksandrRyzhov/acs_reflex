# sip-probe (600 s; registrar <recon-pc>:5060/udp; answer +3s, BYE +25s; VoIP first)

- SIP/1 → recon PC, account 1001: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- callPriority VoIP first: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- phone book before: 200 JSON (application/json) , totalMatches 0
- phone book: room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; record id 10010110005
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- callPriority restored: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- video RTP from terminal: 0 packets, 0 B, NAL types -
- RTP from terminal: 0 packets, payload sizes -; no audio

| t, s | what |
|---|---|
| 0.2 | ← REGISTER 1001, User-Agent `YATE/5.5.0`, Expires 0, Contact `"recon" <sip:1001@<device>:5060>` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000c, cnonce=… → 403 |
| 1.2 | ← REGISTER 1001, User-Agent `YATE/5.5.0`, Expires 3600, Contact `"recon" <sip:1001@<device>:5060>` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000d, cnonce=… → 200 |
| 6.4 | terminal: registerStatus true |
