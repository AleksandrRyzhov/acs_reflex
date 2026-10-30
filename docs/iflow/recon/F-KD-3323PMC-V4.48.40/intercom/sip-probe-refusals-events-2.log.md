# sip-probe refusals-events-2 (window 1800 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `r` — 180, then 480 after --answer-after (ringing, then refused); 2. `408` — 408 Request Timeout at once; 3. `487` — 487 Request Terminated at once; 4. `503` — 503 Service Unavailable at once
- answer 5 s after INVITE, the terminal hangs up; subscribeEvent open
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stopped by stop file at 239.8 s
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `r`: 180, then 480 after --answer-after (ringing, then refused)

- legs: «5005» refused 480 +5.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): гудки сразу, через ~5 с «линия занята»

| t, s | what |
|---|---|
| 39.8 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=631085910`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 39.8 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 39.8 | → 100, 180 Ringing |
| 44.8 | → 480 Temporarily Unavailable after ringing |
| 45 | ← ACK |
| 50 | call over: 5005 — refused 480 +5.2 s after INVITE |

## Call 2 — `408`: 408 Request Timeout at once

- legs: «5005» refused 408 +0.3 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 81.7 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1530197007`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 81.7 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 81.7 | → 100, 408 Request Timeout |
| 82 | ← ACK |
| 87 | call over: 5005 — refused 408 +0.3 s after INVITE |

## Call 3 — `487`: 487 Request Terminated at once

- legs: «5005» refused 487 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 112.3 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=9089629`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 112.3 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 112.3 | → 100, 487 Request Terminated |
| 112.5 | ← ACK |
| 117.5 | call over: 5005 — refused 487 +0.2 s after INVITE |

## Station

| t, s | what |
|---|---|
| 0.1 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000022, cnonce=…, Expires 0 → 403 |
| 0.7 | stream: ? (108 B) |
| 0.8 | terminal: registerStatus (start) → false |
| 0.9 | stream: AccessControllerEvent 3/0x7a serialNo=5911 (586 B) |
| 1.1 | stream: AccessControllerEvent 3/0x79 serialNo=5912 (586 B) |
| 1.2 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000023, cnonce=…, Expires 900 → 200 |
| 4.2 | stream: AccessControllerEvent 2/0x961 serialNo=5913 (586 B) |
| 5.8 | terminal: registerStatus false → true |
| 142 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 142.1 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000024, cnonce=…, Expires 0 → 200 |
| 142.2 | terminal: registerStatus true → false |
| 143 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 143.1 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000025, cnonce=…, Expires 900 → 200 |
| 147.8 | terminal: registerStatus false → true |

- у терминала (человек): звонок 4 (`503`) — «линия занята» сразу, но `INVITE` до станции **не дошёл**: в это время (142 с, через 30 с после отказа `487`) терминал сам снял регистрацию (`Expires: 0`) и зарегистрировался заново — тот же случай, что в `sip-probe-refusals.log.md` (327 с и 530 с). В первом прогоне с потоком (`sip-probe-refusals-events.log.md`, 4 отказа за 130 с) перерегистрации не было
