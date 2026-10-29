# rtsp-probe (channel 101, 16 s, 1 session(s))


## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=5614425`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=5614426`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1634 RTP, 1900913 B, lost 0; 403 frames → 25 fps by RTP clock; 950 kbit/s; frame size median 4699 B, max 6819 B
- NAL types: 7×9, 8×9, FU-A(5)×9, FU-A(1)×394
- IDR: first 63 ms after PLAY; 9 IDR, intervals 2, 2.01, 1.97, 2.02, 2.01, 2, 1.99, 2 s
- audio: PT 0, 398 RTP, 127360 B (7960 B/s), lost 0; payload sizes 320×398; RTP ts deltas 320×298, 640×99; arrival gap median 33.6 ms, max 186.4 ms; level median -41 dBFS, max -10 dBFS; 1 kHz tone in 0 of 796 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=8 median 18 ms, max 50 ms
