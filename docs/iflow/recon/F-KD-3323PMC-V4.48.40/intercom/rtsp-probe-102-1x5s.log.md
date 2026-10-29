# rtsp-probe (channel 102, 5 s, 1 session(s))


## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=68c4e962`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=68c4e963`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 612 RTP, 706552 B, lost 0; 151 frames → 25 fps by RTP clock; 1130 kbit/s; frame size median 4656 B, max 5469 B
- NAL types: 7×4, 8×4, FU-A(5)×4, FU-A(1)×147; in-band SPS codec: avc1.420032
- IDR: first 40 ms after PLAY; 4 IDR, intervals 2, 2.01, 1.98 s
- audio: PT 0, 151 RTP, 48320 B (9664 B/s), lost 0; payload sizes 320×151; RTP ts deltas 320×113, 640×37; arrival gap median 34.6 ms, max 141.5 ms; level median -65 dBFS, max -56 dBFS; 1 kHz tone in 0 of 302 blocks of 20 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=3 median 12 ms, max 16 ms
