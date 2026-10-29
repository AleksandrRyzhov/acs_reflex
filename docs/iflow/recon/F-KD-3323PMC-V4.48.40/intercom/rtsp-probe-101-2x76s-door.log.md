# rtsp-probe (channel 101, 76 s, 2 session(s), remote door open every 15 s)

- +15s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 159 ms, answered at 2026-10-29T12:34:14.267Z
- +30s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 115 ms, answered at 2026-10-29T12:34:29.224Z
- +45s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 161 ms, answered at 2026-10-29T12:34:44.271Z
- +60s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 159 ms, answered at 2026-10-29T12:34:59.269Z
- +75s: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 157 ms, answered at 2026-10-29T12:35:14.268Z

## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=44fc58b5`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=44fc58b6`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 7785 RTP, 9065774 B, lost 0; 1921 frames → 25 fps by RTP clock; 954 kbit/s; frame size median 4695 B, max 6641 B
- NAL types: 7×40, 8×40, FU-A(5)×40, FU-A(1)×1881
- IDR: first 10 ms after PLAY; 40 IDR, intervals 0.11, 2, 1.98, 2.02, 2.01, 2, 1.97, 2, 2.02, 1.98, 2, 2, 2.03, 2, 1.98, 2.01, 1.98, 2, 2, 2.02, 1.99, 2.01, 1.99, 2.01, 1.97, 2, 2.02, 1.98, 2.03, 1.97, 1.99, 2.02, 2.01, 1.99, 2, 2.01, 1.97, 2.02, 2.01 s
- audio: PT 0, 1859 RTP, 594880 B (7827 B/s), lost 0; payload sizes 320×1859; RTP ts deltas 320×1394, 640×464; arrival gap median 34.8 ms, max 367.4 ms; level median -62 dBFS, max -15 dBFS; 1 kHz tone in 0 of 3718 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 2

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=6b04888b`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=6b04888c`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 7773 RTP, 9053821 B, lost 0; 1919 frames → 25 fps by RTP clock; 953 kbit/s; frame size median 4695 B, max 6641 B
- NAL types: 7×39, 8×39, FU-A(5)×39, FU-A(1)×1880
- IDR: first 68 ms after PLAY; 39 IDR, intervals 2, 1.98, 2.02, 2.01, 2, 1.97, 2, 2.02, 1.98, 2, 2, 2.03, 2, 1.98, 2.01, 1.98, 2, 2, 2.02, 1.99, 2.01, 2, 2, 1.97, 2, 2.02, 1.98, 2.03, 1.97, 1.99, 2.02, 2.01, 1.99, 2, 2.01, 1.97, 2.02, 2.01 s
- audio: PT 0, 1856 RTP, 593920 B (7815 B/s), lost 0; payload sizes 320×1856; RTP ts deltas 640×464, 320×1391; arrival gap median 34.8 ms, max 369.1 ms; level median -62 dBFS, max -15 dBFS; 1 kHz tone in 0 of 3712 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=38 median 16 ms, max 54 ms
