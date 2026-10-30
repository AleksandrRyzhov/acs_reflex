# sip-probe phones-center (window 1800 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `n` — 180, no answer (until CANCEL); 2. `a` — 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29; 3. `n` — 180, no answer (until CANCEL)
- answer 3 s after INVITE, our BYE 20 s after 200 OK; subscribeEvent open
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005, 5006: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `n`: 180, no answer (until CANCEL)

- legs: «5005» CANCEL +60 s after INVITE; «5006» CANCEL +60.6 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): гудки дозвона сразу, звонил полторы-две минуты, затем «нет ответа, попробуйте перезвонить позже»

| t, s | what |
|---|---|
| 68.8 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1303773982`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 68.8 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 68.8 | → 100, 180 Ringing |
| 68.9 | terminal: callStatus (start) → idle |
| 128.8 | ← CANCEL «5005» (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`) → 200, 487 |
| 128.8 | ← ACK |
| 129.3 | ← INVITE «5006» (another leg, +60.5 s after the first), From `<sip:1001@<recon-pc>>;tag=1290932290`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 129.3 | → 100, 180 to «5006» |
| 189.9 | ← CANCEL «5006» (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`) → 200, 487 |
| 190 | ← ACK |
| 194.9 | call over: 5005 — CANCEL +60 s after INVITE; 5006 — CANCEL +60.6 s after INVITE |

## Call 2 — `a`: 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29

- legs: «5005» answered, our BYE +23 s after INVITE
- audio RTP from the terminal: 448 packets, first +0 s after 200 OK; PT 0×447; payload sizes 320×447; not RTP: 4 B `00000000`; level median -56 dBFS, max -13 dBFS; 1 kHz tone in 0 of 894 blocks of 20 ms
- video RTP from the terminal: 1847 packets (3 empty), 2155540 B, first +0 s after 200 OK; NAL starts 1×447, 7×9, 8×9, 5×9, 0×4; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): **трубка поднялась**, терминал озвучил «говорите», 4 гудка станции слышны; вверху экрана — время разговора (картинка на экране всегда одна, меняется только строка сверху: вызов, отмена, время разговора)

| t, s | what |
|---|---|
| 294.3 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1628285164`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 294.3 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 294.3 | → 100, 180 Ringing |
| 297.3 | → 200 OK (PCMU, video recvonly) |
| 297.3 | audio RTP: first packet from the terminal (4 B) |
| 297.3 | video RTP: first packet |
| 297.3 | ← ACK |
| 301.3 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 317.3 | → BYE |
| 317.3 | ← SIP/2.0 100 Trying (1 BYE) |
| 318 | ← SIP/2.0 200 OK (1 BYE) |
| 322.3 | call over: 5005 — our BYE +23 s after INVITE |

## Call 3 — `n`: 180, no answer (until CANCEL)

- legs: «5005» CANCEL +11.9 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): случайный повторный набор сразу после звонка 2 — человек положил трубку сам

| t, s | what |
|---|---|
| 350.9 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=2133269056`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 350.9 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 350.9 | → 100, 180 Ringing |
| 362.8 | ← CANCEL «5005» (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`) → 200, 487 |
| 362.9 | ← ACK |
| 367.8 | call over: 5005 — CANCEL +11.9 s after INVITE |

## Station

| t, s | what |
|---|---|
| 0.1 | ← REGISTER 1001, Expires 0, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000018, cnonce=…, Expires 0 → 403 |
| 0.4 | stream: ? (108 B) |
| 0.5 | terminal: registerStatus (start) → false |
| 0.6 | stream: AccessControllerEvent 3/0x7a serialNo=5869 (586 B) |
| 0.8 | stream: AccessControllerEvent 2/0x960 serialNo=5870 (552 B) |
| 1.1 | stream: AccessControllerEvent 2/0x961 serialNo=5871 (552 B) |
| 1.2 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 1.2 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000019, cnonce=…, Expires 900 → 200 |
| 1.3 | stream: AccessControllerEvent 2/0x961 serialNo=5872 (552 B) |
| 1.6 | stream: AccessControllerEvent 2/0x27 serialNo=5873 (550 B) |
| 1.8 | stream: AccessControllerEvent 2/0x407 serialNo=5874 (552 B) |
| 2.1 | stream: AccessControllerEvent 2/0x27 serialNo=5875 (550 B) |
| 2.3 | stream: AccessControllerEvent 2/0x407 serialNo=5876 (552 B) |
| 2.5 | stream: AccessControllerEvent 2/0x960 serialNo=5877 (587 B) |
| 2.8 | stream: AccessControllerEvent 2/0x961 serialNo=5878 (587 B) |
| 3 | stream: AccessControllerEvent 3/0x79 serialNo=5879 (586 B) |
| 3.3 | stream: AccessControllerEvent 2/0x960 serialNo=5880 (586 B) |
| 5.5 | terminal: registerStatus false → true |
| 6.5 | stream: AccessControllerEvent 2/0x961 serialNo=5881 (586 B) |
