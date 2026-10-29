# intercom-call (100 s; reject +3s after ring)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stream ended: timer; callStatus polled 194 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.2 | stream: AccessControllerEvent 3/0x7a serialNo=5831 (586 B) |
| 0.5 | stream: AccessControllerEvent 3/0x79 serialNo=5832 (586 B) |
| 30 | stream: voiceTalkEvent (456 B) cmdType=request |
| 30 | stream: AccessControllerEvent 5/0x33 serialNo=5833 (564 B) |
| 30.4 | callerInfo: 200 JSON (application/json)  |
| 33.1 | callSignal reject (in state idle) → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 134 ms |

## Journal for the same period

- serial 5831 3/0x7a 2026-10-29T17:41:05+03:00
- serial 5832 3/0x79 2026-10-29T17:41:08+03:00
- serial 5833 5/0x33 2026-10-29T17:41:38+03:00
