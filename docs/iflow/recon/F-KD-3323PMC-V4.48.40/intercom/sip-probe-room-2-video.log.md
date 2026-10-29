# sip-probe (600 s; registrar <recon-pc>:5060/udp; answer +3s, BYE +25s)

- SIP/1 → recon PC, account 1001: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book before: 200 JSON (application/json) , totalMatches 0
- phone book: room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; record id 10010110005
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- video RTP from terminal: 1170 packets, 1361180 B, NAL types 0×5, 1×1128, 7×6, 8×6, 5×25
- RTP from terminal: 1 packets, payload sizes 0×1; no audio

| t, s | what |
|---|---|
| 0.1 | ← REGISTER 1001, User-Agent `YATE/5.5.0`, Expires 0, Contact `"recon" <sip:1001@<device>:5060>` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000a, cnonce=… → 403 |
| 1.2 | ← REGISTER 1001, User-Agent `YATE/5.5.0`, Expires 3600, Contact `"recon" <sip:1001@<device>:5060>` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000000b, cnonce=… → 200 |
| 6.3 | terminal: registerStatus true |
| 583.4 | ← INVITE sip:5005@<recon-pc>:5060 — dialed «5005», To `<sip:5005@<recon-pc>:5060>`, From `<sip:1001@<recon-pc>>;tag=1339973433`, auth none |
| 583.4 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 583.4 | → 100 Trying, 180 Ringing |
| 586.4 | → 200 OK (PCMU answer) |
| 586.4 | audio RTP: first packet from terminal (4 B) |
| 586.4 | video RTP: first packet |
| 586.4 | ← ACK |
| 590.4 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 598.6 | ← BYE → 200 |
