# rtsp-probe (channel 101, 10 s, 1 session(s))

- ISAPI GET time before RTSP: n=3 median 17 ms, max 28 ms

## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=7a2f52e3`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=7a2f52e4`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1018 RTP, 1180195 B, lost 0; 251 frames → 25 fps by RTP clock; 944 kbit/s; frame size median 4695 B, max 6715 B
- NAL types: 7×6, 8×6, FU-A(5)×6, FU-A(1)×245
- IDR: first 59 ms after PLAY; 6 IDR, intervals 1.98, 2.01, 2, 2, 2 s
- audio: PT 0, 251 RTP, 80320 B (8032 B/s), lost 0; payload sizes 320×251; RTP ts deltas 320×188, 640×62; arrival gap median 33.9 ms, max 143.2 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=5 median 13 ms, max 21 ms
