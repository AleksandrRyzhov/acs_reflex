# intercom-call (120 s; answer +2s after ring, hangUp +14s after ring)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- open-in-call: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 55 ms
- close-in-call: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 24 ms
- stream ended: timer; callStatus polled 233 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.4 | stream: AccessControllerEvent 3/0x7a serialNo=5828 (586 B) |
| 0.6 | stream: AccessControllerEvent 3/0x79 serialNo=5829 (586 B) |
| 23 | stream: voiceTalkEvent (456 B) cmdType=request |
| 23 | stream: AccessControllerEvent 5/0x33 serialNo=5830 (564 B) |
| 23.4 | callerInfo: 200 JSON (application/json)  |
| 25.5 | callSignal answer (in state idle) → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 112 ms |
| 25.6 | TwoWayAudio open in call → 200 XML (application/xml)  |
| 34.3 | audioData 4 beeps in call: HTTP/1.1 200 OK |
| 34.4 | TwoWayAudio closed |
| 37.4 | callSignal hangUp (in state idle) → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 119 ms |

## Journal for the same period

- serial 5829 3/0x79 2026-10-29T17:39:04+03:00
- serial 5830 5/0x33 2026-10-29T17:39:27+03:00
