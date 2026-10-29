# rtsp-probe (channel 101, 6 s, 12 session(s))


## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=7711235d`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=7711235e`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1652 RTP, 1918977 B, lost 0; 408 frames → 25 fps by RTP clock; 2559 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×12, 8×12, FU-A(5)×12, FU-A(1)×396
- IDR: first 51 ms after PLAY; 10 IDR, intervals 0.14, 0.1, 2.09, 2.01, 2, 1.99, 2.01, 2.01, 2 s
- audio: PT 0, 408 RTP, 130560 B (21760 B/s), lost 0; payload sizes 320×408; RTP ts deltas 320×306, 640×101; arrival gap median 39.9 ms, max 130.8 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 2

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=1b25a0c9`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=1b25a0ca`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1659 RTP, 1925446 B, lost 0; 409 frames → 25 fps by RTP clock; 2567 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×13, 8×13, FU-A(5)×13, FU-A(1)×396
- IDR: first 26 ms after PLAY; 11 IDR, intervals 0.14, 0.1, 2.09, 2.01, 2, 1.99, 2.01, 2.01, 2, 1.99 s
- audio: PT 0, 408 RTP, 130560 B (21760 B/s), lost 0; payload sizes 320×408; RTP ts deltas 320×306, 640×101; arrival gap median 40 ms, max 131 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 3

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=7efc0c32`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=7efc0c33`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1653 RTP, 1920186 B, lost 0; 408 frames → 25 fps by RTP clock; 2560 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×12, 8×12, FU-A(5)×12, FU-A(1)×396
- IDR: first 21 ms after PLAY; 11 IDR, intervals 0.11, 0.11, 2.08, 2.01, 2, 1.98, 2.01, 2, 2, 1.99 s
- audio: PT 0, 408 RTP, 130560 B (21760 B/s), lost 0; payload sizes 320×408; RTP ts deltas 320×306, 640×101; arrival gap median 39.9 ms, max 132 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 4

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=53377cf7`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=53377cf8`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1643 RTP, 1910688 B, lost 0; 406 frames → 25 fps by RTP clock; 2548 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×11, 8×11, FU-A(5)×11, FU-A(1)×395
- IDR: first 48 ms after PLAY; 10 IDR, intervals 0.11, 2.08, 2.01, 2, 1.98, 2.02, 2, 2, 1.99 s
- audio: PT 0, 405 RTP, 129600 B (21600 B/s), lost 0; payload sizes 320×405; RTP ts deltas 640×101, 320×303; arrival gap median 39.5 ms, max 131.9 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 5

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=4695bd9a`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=4695bd9b`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1629 RTP, 1895798 B, lost 0; 403 frames → 25 fps by RTP clock; 2528 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×10, 8×10, FU-A(5)×10, FU-A(1)×393
- IDR: first 64 ms after PLAY; 9 IDR, intervals 2.08, 2.01, 2, 1.98, 2.02, 2, 2, 1.99 s
- audio: PT 0, 403 RTP, 128960 B (21493 B/s), lost 0; payload sizes 320×403; RTP ts deltas 320×302, 640×100; arrival gap median 39.4 ms, max 119.4 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 6

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=4c4d7b5c`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=4c4d7b5d`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 1619 RTP, 1886421 B, lost 0; 401 frames → 25 fps by RTP clock; 2515 kbit/s; frame size median 4700 B, max 7157 B
- NAL types: 7×9, 8×9, FU-A(5)×9, FU-A(1)×392
- IDR: first 71 ms after PLAY; 9 IDR, intervals 1.99, 2.01, 2, 1.98, 2.02, 2, 2, 2 s
- audio: PT 0, 400 RTP, 128000 B (21333 B/s), lost 0; payload sizes 320×400; RTP ts deltas 320×300, 640×99; arrival gap median 39.6 ms, max 119.4 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 7

- OPTIONS: closed; Public: `-`
- DESCRIBE: timeout; auth none; Content-Base `-`
- video: 0 RTP, 0 B, lost 0; 0 frames → 0 fps by RTP clock; 0 kbit/s; frame size median 0 B, max 0 B
- NAL types: 
- IDR: first none; 0 IDR, intervals - s
- audio: no packets
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: error: read ECONNRESET

- ISAPI GET time during RTSP: n=3 median 19 ms, max 23 ms
