# rtsp-probe (channel 101, 8 s, 6 session(s))


## Session 1

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=54629ac8`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=54629ac9`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 837 RTP, 968591 B, lost 0; 205 frames → 25 fps by RTP clock; 969 kbit/s; frame size median 4701 B, max 6789 B
- NAL types: 7×9, 8×9, FU-A(5)×9, FU-A(1)×196
- IDR: first 57 ms after PLAY; 6 IDR, intervals 0.12, 2.04, 2.01, 2, 2.01 s
- audio: PT 0, 205 RTP, 65600 B (8200 B/s), lost 0; payload sizes 320×205; RTP ts deltas 320×153, 640×51; arrival gap median 39.4 ms, max 127.4 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 2

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=38004df2`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=38004df3`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 837 RTP, 968591 B, lost 0; 205 frames → 25 fps by RTP clock; 969 kbit/s; frame size median 4701 B, max 6789 B
- NAL types: 7×9, 8×9, FU-A(5)×9, FU-A(1)×196
- IDR: first 20 ms after PLAY; 6 IDR, intervals 0.12, 2.04, 2.01, 2, 2.01 s
- audio: PT 0, 205 RTP, 65600 B (8200 B/s), lost 0; payload sizes 320×205; RTP ts deltas 320×153, 640×51; arrival gap median 39.3 ms, max 127.3 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 3

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=4df9041f`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=4df90420`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 831 RTP, 963081 B, lost 0; 204 frames → 25 fps by RTP clock; 963 kbit/s; frame size median 4701 B, max 6789 B
- NAL types: 7×8, 8×8, FU-A(5)×8, FU-A(1)×196
- IDR: first 31 ms after PLAY; 6 IDR, intervals 0.14, 1.98, 2.01, 2, 2.01 s
- audio: PT 0, 205 RTP, 65600 B (8200 B/s), lost 0; payload sizes 320×205; RTP ts deltas 320×153, 640×51; arrival gap median 39.3 ms, max 127.2 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 4

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=713e561c`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=713e561d`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 825 RTP, 958329 B, lost 0; 203 frames → 25 fps by RTP clock; 958 kbit/s; frame size median 4701 B, max 6789 B
- NAL types: 7×7, 8×7, FU-A(5)×7, FU-A(1)×196
- IDR: first 52 ms after PLAY; 5 IDR, intervals 2.08, 2, 2, 2.01 s
- audio: PT 0, 203 RTP, 64960 B (8120 B/s), lost 0; payload sizes 320×203; RTP ts deltas 320×151, 640×51; arrival gap median 39.3 ms, max 144.7 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 5

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=7d2fa33b`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=7d2fa33c`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 819 RTP, 953293 B, lost 0; 202 frames → 25 fps by RTP clock; 953 kbit/s; frame size median 4699 B, max 6789 B
- NAL types: 7×6, 8×6, FU-A(5)×6, FU-A(1)×196
- IDR: first 65 ms after PLAY; 5 IDR, intervals 2.03, 2, 2.02, 1.99 s
- audio: PT 0, 202 RTP, 64640 B (8080 B/s), lost 0; payload sizes 320×202; RTP ts deltas 640×51, 320×150; arrival gap median 39.1 ms, max 143.4 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

## Session 6

- OPTIONS: RTSP/1.0 200 OK; Public: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`
- DESCRIBE: RTSP/1.0 200 OK; auth Digest MD5 (no qop); Content-Base `-`
- SETUP video (`trackID=1`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=0-1;ssrc=69425ca0`; Session timeout `-`
- SETUP audio (`trackID=2`): RTSP/1.0 200 OK; Transport `RTP/AVP/TCP;unicast;interleaved=2-3;ssrc=69425ca1`; Session timeout `-`
- PLAY: RTSP/1.0 200 OK; RTP-Info `-`
- TEARDOWN: RTSP/1.0 200 OK
- video: 813 RTP, 948636 B, lost 0; 201 frames → 25 fps by RTP clock; 949 kbit/s; frame size median 4701 B, max 6789 B
- NAL types: 7×5, 8×5, FU-A(5)×5, FU-A(1)×196
- IDR: first 70 ms after PLAY; 5 IDR, intervals 1.99, 2, 2.02, 2 s
- audio: PT 0, 201 RTP, 64320 B (8040 B/s), lost 0; payload sizes 320×201; RTP ts deltas 320×150, 640×50; arrival gap median 39.5 ms, max 143.2 ms
- other interleaved packets (RTCP): 0; out-of-sync bytes: 0; end: closed by us

- ISAPI GET time during RTSP: n=4 median 17 ms, max 32 ms
