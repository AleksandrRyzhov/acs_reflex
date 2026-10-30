# sip-probe refusals (window 1800 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `n` — 180, no answer (until CANCEL); 2. `480` — 480 Temporarily Unavailable at once; 3. `486` — 486 Busy Here at once; 4. `404` — 404 Not Found at once; 5. `603` — 603 Decline at once
- answer 3 s after INVITE, the terminal hangs up
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `n`: 180, no answer (until CANCEL)

- legs: «5005» CANCEL +14.8 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «нет ответа» примерно через 15 с

| t, s | what |
|---|---|
| 38.9 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1764375504`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 38.9 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 38.9 | → 100, 180 Ringing |
| 53.7 | ← CANCEL «5005» (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`) → 200, 487 |
| 53.7 | ← ACK |
| 58.7 | call over: 5005 — CANCEL +14.8 s after INVITE |

## Call 2 — `480`: 480 Temporarily Unavailable at once

- legs: «5005» refused 480 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «нет ответа»; время со слов — как у 486, ~15 с (точно не засекалось)

| t, s | what |
|---|---|
| 147.1 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=411954514`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 147.1 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 147.1 | → 100, 480 Temporarily Unavailable |
| 147.3 | ← ACK |
| 152.3 | call over: 5005 — refused 480 +0.2 s after INVITE |

## Call 3 — `486`: 486 Busy Here at once

- legs: «5005» refused 486 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «нет ответа» примерно через 15 с

| t, s | what |
|---|---|
| 210.1 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1565854982`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 210.1 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 210.1 | → 100, 486 Busy Here |
| 210.3 | ← ACK |
| 215.3 | call over: 5005 — refused 486 +0.2 s after INVITE |

## Call 4 — `404`: 404 Not Found at once

- legs: «5005» refused 404 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята, попробуйте перезвонить позже» — сразу

| t, s | what |
|---|---|
| 403.7 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=610203130`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 403.7 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 403.7 | → 100, 404 Not Found |
| 403.9 | ← ACK |
| 408.9 | call over: 5005 — refused 404 +0.2 s after INVITE |

## Call 5 — `603`: 603 Decline at once

- legs: «5005» refused 603 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу. Набор перед этим (после 404, до 521 с) до станции не дошёл: `INVITE` не было, экран — «линия занята» сразу. Набор после конца опыта (SIP терминала уже возвращён): «ошибка соединения, попробуйте позвонить позже» — сразу

| t, s | what |
|---|---|
| 521.1 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1196611535`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 521.1 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 521.1 | → 100, 603 Decline |
| 521.3 | ← ACK |
| 526.3 | call over: 5005 — refused 603 +0.2 s after INVITE |

## Station

| t, s | what |
|---|---|
| 0.2 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000012, cnonce=…, Expires 0 → 403 |
| 0.4 | terminal: registerStatus (start) → false |
| 1.2 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000013, cnonce=…, Expires 900 → 200 |
| 5.5 | terminal: registerStatus false → true |
| 327.3 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 327.3 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000014, cnonce=…, Expires 0 → 200 |
| 327.6 | terminal: registerStatus true → false |
| 328.3 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 328.3 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000015, cnonce=…, Expires 900 → 200 |
| 332.7 | terminal: registerStatus false → true |
| 529.7 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 529.7 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000016, cnonce=…, Expires 0 → 200 |
| 530.2 | terminal: registerStatus true → false |
| 530.7 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 530.7 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000017, cnonce=…, Expires 900 → 200 |
| 535.3 | terminal: registerStatus false → true |
