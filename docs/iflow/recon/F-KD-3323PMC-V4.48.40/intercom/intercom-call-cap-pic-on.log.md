# intercom-call (90 s; no signals; cap-pic on)

- AcsCfg.uploadCapPicWhenCallEnabled: was false, set true → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stream ended: server closed the stream; callStatus polled 166 times

| t, s | what |
|---|---|
| 0.1 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.2 | stream: AccessControllerEvent 3/0x7a serialNo=5800 (586 B) |
| 0.4 | stream: AccessControllerEvent 2/0x27 serialNo=5801 (550 B) |
| 0.7 | stream: AccessControllerEvent 2/0x407 serialNo=5802 (552 B) |
| 1.1 | stream: AccessControllerEvent 2/0x27 serialNo=5803 (550 B) |
| 1.3 | stream: AccessControllerEvent 2/0x407 serialNo=5804 (552 B) |
| 1.5 | stream: AccessControllerEvent 2/0x27 serialNo=5805 (550 B) |
| 1.8 | stream: AccessControllerEvent 2/0x407 serialNo=5806 (552 B) |
| 2 | stream: AccessControllerEvent 2/0x27 serialNo=5807 (550 B) |
| 2.2 | stream: AccessControllerEvent 2/0x407 serialNo=5808 (552 B) |
| 2.5 | stream: AccessControllerEvent 3/0x79 serialNo=5809 (586 B) |
| 8.8 | stream: voiceTalkEvent (456 B) |
| 8.9 | stream: AccessControllerEvent 5/0x33 serialNo=5810 (564 B) |
- AcsCfg.uploadCapPicWhenCallEnabled restored to false → 200 JSON (application/json) statusCode=1 subStatusCode=ok

## Journal for the same period

- serial 5807 2/0x27 2026-10-29T16:48:59+03:00
- serial 5808 2/0x407 2026-10-29T16:49:01+03:00
- serial 5809 3/0x79 2026-10-29T16:49:02+03:00
- serial 5810 5/0x33 2026-10-29T16:49:10+03:00
- serial 5811 3/0x7a 2026-10-29T16:49:20+03:00
- serial 5812 2/0x27 2026-10-29T16:49:21+03:00
- serial 5813 2/0x407 2026-10-29T16:49:22+03:00
