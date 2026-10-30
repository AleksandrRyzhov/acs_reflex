# sip-probe variants (window 2400 s; registrar <recon-pc>:5060/udp; expires 15)

- plan: 1. `a` — 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29; 2. `b` — a + Allow, Supported, User-Agent, Contact ;transport=udp, a=ptime:20, telephone-event; 3. `c` — 183 Session Progress with SDP and our RTP at once, then 200 OK; 4. `d` — a with PCMA (the second supported codec of the offer; the first one, PCMU, is a); 5. `e` — 200 OK at once, no 180; 6. `f` — a with VoIP first in callPriority for this call
- answer 3 s after INVITE, our BYE 30 s after 200 OK
- SIP/1 → recon PC, account 1001, expires 15: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- phone book (0 records before): room 5 → 5005: 200 JSON (application/json) statusCode=1 subStatusCode=ok; new record id 10010110005
- phone book record 10010110005 deleted: 200 JSON (application/json) statusCode=1 subStatusCode=ok
- SIP/1 restored: 200 XML (application/xml) statusCode=1 subStatusCode=ok
- check SIP/1: enabled false, same as before: true
- check callPriority same as before: true
- check phone book: 0 records (before: 0)

## Call 1 — `a`: 180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29

- legs: «5005» answered, terminal BYE +15.3 s after INVITE
- audio RTP from the terminal: 1 packets, first +0 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1166 packets (3 empty), 1356464 B, first +0 s after 200 OK; NAL starts 1×281, 7×6, 8×6, 5×6, 0×2; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам

| t, s | what |
|---|---|
| 35.6 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=782285708`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 35.6 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 35.6 | → 100, 180 Ringing |
| 38.6 | → 200 OK (PCMU, video recvonly) |
| 38.6 | audio RTP: first packet from the terminal (4 B) |
| 38.6 | video RTP: first packet |
| 38.7 | ← ACK |
| 42.7 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 50.9 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 55.9 | call over: 5005 — terminal BYE +15.3 s after INVITE |

## Call 2 — `b`: a + Allow, Supported, User-Agent, Contact ;transport=udp, a=ptime:20, telephone-event

- legs: «5005» answered, terminal BYE +15.8 s after INVITE
- audio RTP from the terminal: 1 packets, first +0 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1222 packets (3 empty), 1421856 B, first +0 s after 200 OK; NAL starts 1×295, 7×6, 8×6, 5×6, 0×2; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам

| t, s | what |
|---|---|
| 86.5 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1197120230`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 86.5 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 86.5 | → 100, 180 Ringing |
| 89.5 | → 200 OK (PCMU + telephone-event, video recvonly) |
| 89.5 | audio RTP: first packet from the terminal (4 B) |
| 89.5 | video RTP: first packet |
| 89.6 | ← ACK |
| 93.6 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 102.3 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 107.3 | call over: 5005 — terminal BYE +15.8 s after INVITE |

## Call 3 — `c`: 183 Session Progress with SDP and our RTP at once, then 200 OK

- legs: «5005» answered, terminal BYE +15.3 s after INVITE
- audio RTP from the terminal: 1 packets, first +-2.9 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1470 packets (3 empty), 1707972 B, first +-2.9 s after 200 OK; NAL starts 7×8, 8×8, 5×8, 1×352, 0×3; SPS codec avc1.420032; first IDR +-2.8 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам (гудки шли ещё до ответа — тоже не слышны)

| t, s | what |
|---|---|
| 125 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=575679952`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 125 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 125 | → 100, 183 Session Progress with SDP; our RTP starts |
| 125.1 | audio RTP: first packet from the terminal (4 B) |
| 125.1 | video RTP: first packet |
| 128 | → 200 OK (PCMU, video recvonly) |
| 128.1 | ← ACK |
| 129 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 140.3 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 145.3 | call over: 5005 — terminal BYE +15.3 s after INVITE |

## Call 4 — `d`: a with PCMA (the second supported codec of the offer; the first one, PCMU, is a)

- legs: «5005» answered, terminal BYE +14.8 s after INVITE
- audio RTP from the terminal: 1 packets, first +0 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1118 packets (3 empty), 1304956 B, first +0 s after 200 OK; NAL starts 1×269, 7×6, 8×6, 5×6, 0×2; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам

| t, s | what |
|---|---|
| 178.2 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=1237401289`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 178.2 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 178.2 | → 100, 180 Ringing |
| 181.2 | → 200 OK (PCMA, video recvonly) |
| 181.2 | audio RTP: first packet from the terminal (4 B) |
| 181.2 | video RTP: first packet |
| 181.3 | ← ACK |
| 185.3 | RTP: 4 beeps sent (PCMA, 20 ms packets), silence follows |
| 193 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 198 | call over: 5005 — terminal BYE +14.8 s after INVITE |

## Call 5 — `e`: 200 OK at once, no 180

- legs: «5005» answered, terminal BYE +15 s after INVITE
- audio RTP from the terminal: 1 packets, first +0 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1446 packets (3 empty), 1679476 B, first +0 s after 200 OK; NAL starts 7×8, 8×8, 5×8, 1×346, 0×3; SPS codec avc1.420032; first IDR +0.1 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам

| t, s | what |
|---|---|
| 214.2 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=769891412`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 214.2 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 214.2 | → 100 |
| 214.2 | → 200 OK (PCMU, video recvonly) |
| 214.2 | audio RTP: first packet from the terminal (4 B) |
| 214.2 | video RTP: first packet |
| 214.2 | ← ACK |
| 218.2 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 229.2 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 234.2 | call over: 5005 — terminal BYE +15 s after INVITE |

## Call 6 — `f`: a with VoIP first in callPriority for this call

- legs: «5005» answered, terminal BYE +15.2 s after INVITE
- audio RTP from the terminal: 1 packets, first +0 s after 200 OK; PT -; payload sizes -; not RTP: 4 B `00000000`; no audio
- video RTP from the terminal: 1173 packets (3 empty), 1364868 B, first +0 s after 200 OK; NAL starts 1×282, 7×6, 8×6, 5×6, 0×2; SPS codec avc1.420032; first IDR +0 s after 200 OK, IDR interval median 2 s
- у терминала (человек): «нет ответа», гудков станции не слышно; трубку терминал положил сам

| t, s | what |
|---|---|
| 251.8 | ← INVITE «5005», From `<sip:1001@<recon-pc>>;tag=825932014`, auth none; user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, content-type: `application/sdp` |
| 251.8 | INVITE SDP: m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101 · a=rtpmap:98 G7221/16000 · a=rtpmap:115 OPUS/16000 · a=rtpmap:0 PCMU/8000 · a=rtpmap:8 PCMA/8000 · a=rtpmap:103 G726-32/8000 · a=rtpmap:104 MP4A-LATM/16000 · a=rtpmap:100 MP4A-LATM/16000 · a=rtpmap:18 G729/8000 · a=rtpmap:101 telephone-event/8000 · a=sendrecv · m=video 9856 RTP/AVP 96 · a=rtpmap:96 H264/90000 · a=fmtp:96 profile-level-id=42801F;packetization-mode=1 · a=sendonly |
| 251.8 | → 100, 180 Ringing |
| 254.8 | → 200 OK (PCMU, video recvonly) |
| 254.8 | audio RTP: first packet from the terminal (4 B) |
| 254.8 | video RTP: first packet |
| 254.8 | ← ACK |
| 258.8 | RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows |
| 267 | ← BYE (user-agent: `YATE/5.5.0`, allow: `ACK, INVITE, BYE, CANCEL, MESSAGE, OPTIONS, INFO`, reason: `SIP;text="0"`) → 200 |
| 272 | call over: 5005 — terminal BYE +15.2 s after INVITE |
| 272.1 | callPriority restored: 200 JSON (application/json) statusCode=1 subStatusCode=ok |

## Station

| t, s | what |
|---|---|
| 0.3 | terminal: registerStatus (start) → false |
| 0.4 | ← REGISTER 1001, Expires 900, Contact `"recon" <sip:1001@<device>:5060>`, User-Agent `YATE/5.5.0` → 401 |
| 0.4 | ← REGISTER with Digest username="1001", realm="reflex-recon", nonce=…, uri="sip:<recon-pc>:5060", response=…, algorithm=MD5, qop=auth, nc=00000011, cnonce=…, Expires 900 → 200 |
| 5.3 | terminal: registerStatus false → true |
| 234.2 | callPriority VoIP first: 200 JSON (application/json) statusCode=1 subStatusCode=ok |
