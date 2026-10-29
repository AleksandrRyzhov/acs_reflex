# intercom-call (75 s; answer +3s after ring, hangUp +15s after ring)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stream ended: timer; callStatus polled 146 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.1 | stream: voiceTalkEvent (455 B) cmdType=cancel |
| 0.2 | stream: AccessControllerEvent 3/0x7a serialNo=5811 (586 B) |
| 0.4 | stream: AccessControllerEvent 2/0x27 serialNo=5812 (550 B) |
| 0.8 | stream: AccessControllerEvent 2/0x407 serialNo=5813 (552 B) |
| 1 | stream: AccessControllerEvent 2/0x27 serialNo=5814 (550 B) |
| 1.2 | stream: AccessControllerEvent 5/0x4b serialNo=5815 (913 B) |
| 1.3 | stream: binary 25846 B — Content-Disposition: form-data; name="Picture"; filename="Picture.jpg"; Content-Type: image/jpeg; Content-Length: 25844; Content-ID: pictureImage |
| 1.5 | stream: AccessControllerEvent 5/0x15 serialNo=5816 (565 B) |
| 1.8 | stream: AccessControllerEvent 2/0x407 serialNo=5817 (552 B) |
| 2 | stream: AccessControllerEvent 2/0x27 serialNo=5818 (550 B) |
| 2.2 | stream: AccessControllerEvent 5/0x16 serialNo=5819 (565 B) |
| 2.5 | stream: AccessControllerEvent 2/0x407 serialNo=5820 (552 B) |
| 2.7 | stream: AccessControllerEvent 3/0x79 serialNo=5821 (586 B) |
| 5.5 | stream: voiceTalkEvent (456 B) cmdType=request |
| 5.6 | stream: AccessControllerEvent 5/0x33 serialNo=5822 (564 B) |
| 5.7 | callerInfo: 200 JSON (application/json)  |
| 8.9 | callSignal answer (in state idle) → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 116 ms |
| 20.8 | callSignal hangUp (in state idle) → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 121 ms |

## Journal for the same period

- serial 5820 2/0x407 2026-10-29T16:58:31+03:00
- serial 5821 3/0x79 2026-10-29T16:58:35+03:00
- serial 5822 5/0x33 2026-10-29T16:58:40+03:00
