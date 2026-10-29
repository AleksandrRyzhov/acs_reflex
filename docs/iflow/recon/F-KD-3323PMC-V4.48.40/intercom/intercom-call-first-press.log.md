# intercom-call (150 s; no signals)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
>>> listening: press the call button on the terminal
  +0s stream: ? (108 B)
  +0.1s callStatus: (start) → idle
  +0.4s stream: AccessControllerEvent 3/0x7a serialNo=5794 (586 B)
  +0.7s stream: AccessControllerEvent 3/0x79 serialNo=5795 (586 B)
- stream ended: timer; callStatus polled 293 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.4 | stream: AccessControllerEvent 3/0x7a serialNo=5794 (586 B) |
| 0.7 | stream: AccessControllerEvent 3/0x79 serialNo=5795 (586 B) |

## Journal for the same period

- serial 5795 3/0x79 2026-10-29T15:36:17+03:00

→ D:\acs_reflex\docs\iflow\recon\F-KD-3323PMC-V4.48.40\intercom\intercom-call.log.md
