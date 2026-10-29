# intercom-call (150 s; answer +3s after ring, hangUp +12s after ring)

- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- stream ended: server closed the stream; callStatus polled 282 times

| t, s | what |
|---|---|
| 0 | stream: ? (108 B) |
| 0.1 | callStatus: (start) → idle |
| 0.2 | stream: AccessControllerEvent 3/0x7a serialNo=5834 (586 B) |
| 0.4 | stream: AccessControllerEvent 2/0x27 serialNo=5835 (550 B) |
| 0.6 | stream: AccessControllerEvent 2/0x407 serialNo=5836 (552 B) |
| 0.9 | stream: AccessControllerEvent 5/0x4b serialNo=5837 (912 B) |
| 1 | stream: binary 32096 B — Content-Disposition: form-data; name="Picture"; filename="Picture.jpg"; Content-Type: image/jpeg; Content-Length: 32094; Content-ID: pictureImage |
| 1.2 | stream: AccessControllerEvent 5/0x15 serialNo=5838 (565 B) |
| 1.5 | stream: AccessControllerEvent 5/0x16 serialNo=5839 (565 B) |
| 1.7 | stream: AccessControllerEvent 5/0x4b serialNo=5840 (913 B) |
| 1.8 | stream: binary 29449 B — Content-Disposition: form-data; name="Picture"; filename="Picture.jpg"; Content-Type: image/jpeg; Content-Length: 29447; Content-ID: pictureImage |
| 2 | stream: AccessControllerEvent 5/0x15 serialNo=5841 (565 B) |
| 2.3 | stream: AccessControllerEvent 5/0x16 serialNo=5842 (565 B) |
| 2.5 | stream: AccessControllerEvent 2/0x27 serialNo=5843 (550 B) |
| 2.7 | stream: AccessControllerEvent 2/0x407 serialNo=5844 (552 B) |
| 3 | stream: AccessControllerEvent 3/0x79 serialNo=5845 (586 B) |

## Journal for the same period

- serial 5845 3/0x79 2026-10-29T22:06:39+03:00
- serial 5846 3/0x7a 2026-10-29T22:07:41+03:00
- serial 5847 2/0x27 2026-10-29T22:07:43+03:00
- serial 5848 2/0x407 2026-10-29T22:07:45+03:00
