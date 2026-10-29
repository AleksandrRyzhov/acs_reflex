# rtsp-probe (channel 101, 120 s, 1 session(s), remote door open every 15 s)

- +15s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 113 ms
- +30s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 180 ms
- +45s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 144 ms
- +60s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 139 ms
- +75s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 138 ms
- +90s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 139 ms
- +105s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 155 ms

## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=48b0e66b`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=48b0e66c`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 12303 RTP, 14330061 B, lost 0; 3027 frames → 25 fps by RTP clock; 955 kbit/s; frame size median 4693 B, max 6671 B
- NAL types: 7×61, 8×61, FU-A(5)×61, FU-A(1)×2966
- IDR: first 58 ms after PLAY; 61 IDR, intervals 1.97, 2, 2.02, 2, 2, 1.99, 2.01, 2, 1.99, 1.98, 2.02, 1.99, 2.01, 1.98, 2.02, 2, 1.99, 2.02, 2, 1.99, 1.99, 2, 2.02, 1.98, 2, 2, 2.01, 1.99, 2.01, 2, 2.01, 2, 1.97, 2.03, 1.99, 1.99, 2.01, 2.01, 2, 2, 1.99, 2, 2, 1.98, 2.03, 1.97, 2.01, 2.02, 1.97, 2.02, 1.98, 2, 2.03, 1.97, 2.02, 1.98, 2, 2.01, 2.01, 1.99 s
- audio: PT 0, 2940 RTP, 940800 B (7840 B/s), lost 0; payload sizes 320×2940; RTP ts deltas 640×735, 320×2204; arrival gap median 33.9 ms, max 359.4 ms; level median -63 dBFS, max -28 dBFS; 1 kHz tone in 0 of 5880 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=60 median 17 ms, max 42 ms
