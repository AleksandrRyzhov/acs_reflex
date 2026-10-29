# intercom-call (120 s; no signals)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stream ended: timer; callStatus polled 234 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.2 | stream: AccessControllerEvent 3/0x7a serialNo=5823 (586 B) |
| 0.4 | stream: AccessControllerEvent 3/0x79 serialNo=5824 (586 B) |
| 36.4 | stream: voiceTalkEvent (456 B) cmdType=request |
| 36.6 | stream: AccessControllerEvent 5/0x33 serialNo=5825 (564 B) |
| 36.8 | callerInfo: 200 JSON (application/json)  |
| 100.9 | stream: voiceTalkEvent (455 B) cmdType=cancel |

## Journal for the same period

- serial 5824 3/0x79 2026-10-29T17:06:21+03:00
- serial 5825 5/0x33 2026-10-29T17:06:57+03:00
