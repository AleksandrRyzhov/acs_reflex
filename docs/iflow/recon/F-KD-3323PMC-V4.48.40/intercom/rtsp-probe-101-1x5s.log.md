# rtsp-probe (channel 101, 5 s, 1 session(s))


## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=28cfac45`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=28cfac46`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 611 RTP, 704655 B, lost 0; 151 frames → 25 fps by RTP clock; 1127 kbit/s; frame size median 4650 B, max 5424 B
- NAL types: 7×4, 8×4, FU-A(5)×4, FU-A(1)×147; in-band SPS codec: avc1.420032
- IDR: first 62 ms after PLAY; 4 IDR, intervals 1.98, 2.02, 1.98 s
- audio: PT 0, 151 RTP, 48320 B (9664 B/s), lost 0; payload sizes 320×151; RTP ts deltas 320×112, 640×38; arrival gap median 34.3 ms, max 132.2 ms; level median -63 dBFS, max -53 dBFS; 1 kHz tone in 0 of 302 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=3 median 21 ms, max 33 ms
