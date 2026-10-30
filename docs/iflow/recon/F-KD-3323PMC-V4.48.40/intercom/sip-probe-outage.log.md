# sip-probe outage (window 1150 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `a` — 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29; 2. `a` — 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29; 3. `n` — 180, no answer (until CANCEL)
- answer 3 s after INVITE, our BYE 10 s after 200 OK; subscribeEvent open
- station outage at 15 s for 120 s
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `a`: 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29

- legs: «5005» answered, our BYE +13 s after INVITE
- audio RTP from the terminal: 241 packets, first +0 s after 200 OK; PT 0×240; payload sizes 320×240; not RTP: 4 B `00000000`; level median -53 dBFS, max -21 dBFS; 1 kHz tone in 0 of 480 blocks of 20 ms
- video RTP from the terminal: 1018 packets (3 empty), 1185068 B, first +0 s after 200 OK; NAL starts 1×245, 7×5, 8×5, 5×5, 0×2; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): разговор, гудки станции слышны (станция поднялась без регистрации терминала, `INVITE` пришёл сразу)

| t, s | what |
|---|---|
| 157.9 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=797455599`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 157.9 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 157.9 | → 100, 180 Ringing |
| 160.9 | → 200 OK (PCMU, video recvonly) |
| 160.9 | audio RTP: first packet from the terminal (4 B) |
| 160.9 | video RTP: first packet |
| 160.9 | ← ACK |
| 164.9 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 170.9 | → BYE |
| 170.9 | ← SIP/2.0 100 Trying (1 BYE) |
| 171.6 | ← SIP/2.0 200 OK (1 BYE) |
| 175.9 | call over: 5005 — our BYE +13 s after INVITE |

## Station

- у терминала (человек): набор «5» во время сбоя станции (15–135 с) — через 5–7 с «линия занята, попробуйте позвонить позже», `INVITE` на станцию не дошёл (порт закрыт). Обновление регистрации — в 676 с: через 675 с после первой, т. е. 3/4 от `Expires: 900`

| t, s | what |
|---|---|
| 0.1 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000001e, cnonce=…, Expires 0 → 403 |
| 0.5 | stream: ? (108 B) |
| 0.5 | terminal: registerStatus (start) → false |
| 0.7 | stream: AccessControllerEvent 3/0x7a serialNo=5893 (586 B) |
| 0.9 | stream: AccessControllerEvent 3/0x79 serialNo=5894 (586 B) |
| 1.2 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=0000001f, cnonce=…, Expires 900 → 200 |
| 2 | stream: AccessControllerEvent 2/0x961 serialNo=5895 (586 B) |
| 5.5 | terminal: registerStatus false → true |
| 15.5 | station DOWN (UDP 5060 closed) for 120 s |
| 32.1 | stream: AccessControllerEvent 5/0x4b serialNo=5896 (912 B) |
| 32.2 | stream: binary 24568 B |
| 32.4 | stream: AccessControllerEvent 5/0x15 serialNo=5897 (564 B) |
| 35 | stream: AccessControllerEvent 5/0x16 serialNo=5898 (564 B) |
| 135.5 | station UP again, fresh nonce (registration forgotten) |
| 676.1 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 676.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000020, cnonce=…, Expires 900 → 200 |
