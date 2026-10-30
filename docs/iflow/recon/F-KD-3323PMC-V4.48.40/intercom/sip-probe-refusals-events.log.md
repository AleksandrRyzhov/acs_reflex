# sip-probe refusals-events (window 1800 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `a` — 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29; 2. `480` — 480 Temporarily Unavailable at once; 3. `486` — 486 Busy Here at once; 4. `404` — 404 Not Found at once; 5. `603` — 603 Decline at once
- answer 3 s after INVITE, our BYE 25 s after 200 OK; subscribeEvent open; DTMF `#` by tone 5 s after ACK
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `a`: 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29

- legs: «5005» answered, our BYE +28 s after INVITE
- audio RTP from the terminal: 617 packets, first +0.1 s after 200 OK; PT 0×616; payload sizes 320×616; not RTP: 4 B `00000000`; level median -58 dBFS, max -17 dBFS; 1 kHz tone in 0 of 1232 blocks of 20 ms
- video RTP from the terminal: 2543 packets (3 empty), 2958092 B, first +0.1 s after 200 OK; NAL starts 1×612, 7×13, 8×13, 5×13, 0×5; SPS codec avc1.420032; first IDR +0.2 s after 200 OK, IDR interval median 2 s
- у терминала (человек): разговор, гудки слышны; тон «#» в звуке (через 5 с после ACK, 200 мс, без `telephone-event` в ответе) слышен как двойной писк, **дверь не открылась** (`3/0x400` в потоке нет)

| t, s | what |
|---|---|
| 60.3 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1396323649`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 60.3 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 60.3 | → 100, 180 Ringing |
| 63.3 | → 200 OK (PCMU, video recvonly) |
| 63.4 | audio RTP: first packet from the terminal (4 B) |
| 63.4 | video RTP: first packet |
| 63.4 | ← ACK |
| 67.4 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 68.4 | RTP: in-band DTMF tone «#» sent (PCMU, 200 ms per digit) |
| 88.3 | → BYE |
| 88.4 | ← SIP/2.0 100 Trying (1 BYE) |
| 89.1 | ← SIP/2.0 200 OK (1 BYE) |
| 93.3 | call over: 5005 — our BYE +28 s after INVITE |

## Call 2 — `480`: 480 Temporarily Unavailable at once

- legs: «5005» refused 480 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 120.1 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=617609914`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 120.1 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 120.1 | → 100, 480 Temporarily Unavailable |
| 120.3 | ← ACK |
| 125.3 | call over: 5005 — refused 480 +0.2 s after INVITE |

## Call 3 — `486`: 486 Busy Here at once

- legs: «5005» refused 486 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 166.9 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=448844686`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 166.9 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 166.9 | → 100, 486 Busy Here |
| 167.1 | ← ACK |
| 172.1 | call over: 5005 — refused 486 +0.2 s after INVITE |

## Call 4 — `404`: 404 Not Found at once

- legs: «5005» refused 404 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 204.2 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1287428008`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 204.2 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 204.2 | → 100, 404 Not Found |
| 204.4 | ← ACK |
| 209.4 | call over: 5005 — refused 404 +0.2 s after INVITE |

## Call 5 — `603`: 603 Decline at once

- legs: «5005» refused 603 +0.2 s after INVITE
- audio RTP from the terminal: none
- video RTP from the terminal: none
- у терминала (человек): «линия занята» — сразу

| t, s | what |
|---|---|
| 242.4 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=322998485`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 242.4 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 242.4 | → 100, 603 Decline |
| 242.6 | ← ACK |
| 247.6 | call over: 5005 — refused 603 +0.2 s after INVITE |

## Station

| t, s | what |
|---|---|
| 0.3 | stream: ? (108 B) |
| 0.4 | terminal: registerStatus (start) → true |
| 0.4 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.5 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000021, cnonce=…, Expires 900 → 200 |
| 0.6 | stream: AccessControllerEvent 3/0x7a serialNo=5899 (586 B) |
| 0.8 | stream: AccessControllerEvent 5/0x4b serialNo=5900 (913 B) |
| 0.9 | stream: binary 23056 B |
| 1.1 | stream: AccessControllerEvent 5/0x15 serialNo=5901 (565 B) |
| 1.3 | stream: AccessControllerEvent 5/0x16 serialNo=5902 (565 B) |
| 1.6 | stream: AccessControllerEvent 5/0x4b serialNo=5903 (913 B) |
| 1.6 | stream: binary 27864 B |
| 1.9 | stream: AccessControllerEvent 5/0x15 serialNo=5904 (565 B) |
| 2.1 | stream: AccessControllerEvent 5/0x16 serialNo=5905 (565 B) |
| 2.4 | stream: AccessControllerEvent 5/0x4b serialNo=5906 (913 B) |
| 2.4 | stream: binary 24662 B |
| 2.7 | stream: AccessControllerEvent 5/0x15 serialNo=5907 (565 B) |
| 2.9 | stream: AccessControllerEvent 5/0x16 serialNo=5908 (565 B) |
| 3.1 | stream: AccessControllerEvent 3/0x79 serialNo=5909 (586 B) |
| 3.4 | stream: AccessControllerEvent 2/0x961 serialNo=5910 (586 B) |
