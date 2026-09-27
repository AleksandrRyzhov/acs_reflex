# stream (subscribe, 120 s)
- subscribe: HTTP 200, 401 round trips 1, content-type `multipart/mixed; boundary=MIME_boundary`
- +30s remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok
- ended: timer
- boundary: `multipart/mixed; boundary=MIME_boundary`

| t, s | part headers | content |
|---|---|---|
| 0 | Content-Type: application/xml; charset="UTF-8"; Content-Length: 106 | ? (108 B) |
| 0.1 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 584 | AccessControllerEvent 3/0x7a serialNo=1158 (586 B) |
| 0.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 548 | AccessControllerEvent 2/0x27 serialNo=1159 (550 B) |
| 0.6 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 550 | AccessControllerEvent 2/0x407 serialNo=1160 (552 B) |
| 0.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1b serialNo=1161 (565 B) |
| 1.1 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1162 (565 B) |
| 1.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1b serialNo=1163 (565 B) |
| 1.5 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 884 | AccessControllerEvent 5/0x4b serialNo=1164 (886 B) |
| 1.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1165 (565 B) |
| 2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1166 (565 B) |
| 2.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x16 serialNo=1167 (565 B) |
| 2.5 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1b serialNo=1168 (565 B) |
| 2.7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1169 (565 B) |
| 3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1b serialNo=1170 (565 B) |
| 3.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1171 (565 B) |
| 3.4 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1b serialNo=1172 (565 B) |
| 3.6 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1173 (565 B) |
| 3.9 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x18 serialNo=1174 (565 B) |
| 4.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x17 serialNo=1175 (565 B) |
| 4.4 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1176 (565 B) |
| 4.7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x18 serialNo=1177 (565 B) |
| 4.9 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x17 serialNo=1178 (565 B) |
| 5.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1179 (565 B) |
| 5.4 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x18 serialNo=1180 (565 B) |
| 5.6 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x17 serialNo=1181 (565 B) |
| 5.9 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1182 (565 B) |
| 6.1 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x16 serialNo=1183 (565 B) |
| 6.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x18 serialNo=1184 (565 B) |
| 6.6 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x17 serialNo=1185 (565 B) |
| 6.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1186 (565 B) |
| 7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x19 serialNo=1187 (565 B) |
| 7.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1188 (565 B) |
| 7.5 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x16 serialNo=1189 (565 B) |
| 7.7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x18 serialNo=1190 (565 B) |
| 8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x17 serialNo=1191 (565 B) |
| 8.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x15 serialNo=1192 (565 B) |
| 8.4 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x19 serialNo=1193 (565 B) |
| 8.7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x16 serialNo=1194 (565 B) |
| 9 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 563 | AccessControllerEvent 5/0x1a serialNo=1195 (565 B) |
| 9.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 584 | AccessControllerEvent 3/0x79 serialNo=1196 (586 B) |
| 19 | Content-Type: application/json; charset="UTF-8"; Content-Length: 273 | heartBeat (275 B) |
| 29 | Content-Type: application/json; charset="UTF-8"; Content-Length: 273 | heartBeat (275 B) |
| 30.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 599 | AccessControllerEvent 3/0x400 serialNo=1197 (601 B) |
| 30.7 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x15 serialNo=1198 (564 B) |
| 33.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x16 serialNo=1199 (564 B) |
| 34.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 883 | AccessControllerEvent 5/0x4b serialNo=1200 (885 B) |
| 35.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x15 serialNo=1201 (564 B) |
| 37.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x16 serialNo=1202 (564 B) |
| 50.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 883 | AccessControllerEvent 5/0x4b serialNo=1203 (885 B) |
| 50.6 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x15 serialNo=1204 (564 B) |
| 53.3 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x16 serialNo=1205 (564 B) |
| 64.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 770 | AccessControllerEvent 5/0x1 serialNo=1206 (772 B) |
| 64.5 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x15 serialNo=1207 (564 B) |
| 67.2 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x16 serialNo=1208 (564 B) |
| 67.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 770 | AccessControllerEvent 5/0x1 serialNo=1209 (772 B) |
| 68 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x15 serialNo=1210 (564 B) |
| 70.8 | Content-Disposition: form-data; name="AccessControllerEvent"; Content-Type: application/json; charset="UTF-8"; Content-Length: 562 | AccessControllerEvent 5/0x16 serialNo=1211 (564 B) |

- heartbeats: 8, intervals min 10 s / max 18 s

## Journal for the same period

- serial 1156 5/0x15 2026-09-28T00:23:57+03:00
- serial 1155 5/0x4b 2026-09-28T00:23:57+03:00 cardOrfaceOrPw card
- serial 1157 5/0x16 2026-09-28T00:24:00+03:00
- serial 1158 3/0x7a 2026-09-28T00:24:03+03:00
- serial 1159 2/0x27 2026-09-28T00:24:04+03:00
- serial 1160 2/0x407 2026-09-28T00:24:06+03:00
- serial 1161 5/0x1b 2026-09-28T00:24:09+03:00
- serial 1162 5/0x1a 2026-09-28T00:24:09+03:00
- serial 1163 5/0x1b 2026-09-28T00:24:12+03:00
- serial 1165 5/0x15 2026-09-28T00:24:15+03:00
- serial 1164 5/0x4b 2026-09-28T00:24:15+03:00 cardOrfaceOrPw card
- serial 1166 5/0x1a 2026-09-28T00:24:16+03:00
- serial 1167 5/0x16 2026-09-28T00:24:16+03:00
- serial 1168 5/0x1b 2026-09-28T00:24:17+03:00
- serial 1169 5/0x1a 2026-09-28T00:24:17+03:00
- serial 1170 5/0x1b 2026-09-28T00:24:17+03:00
- serial 1171 5/0x1a 2026-09-28T00:24:18+03:00
- serial 1172 5/0x1b 2026-09-28T00:24:18+03:00
- serial 1173 5/0x1a 2026-09-28T00:24:18+03:00
- serial 1174 5/0x18 2026-09-28T00:24:21+03:00
- serial 1175 5/0x17 2026-09-28T00:24:21+03:00
- serial 1176 5/0x15 2026-09-28T00:24:21+03:00
- serial 1177 5/0x18 2026-09-28T00:24:21+03:00
- serial 1178 5/0x17 2026-09-28T00:24:21+03:00
- serial 1179 5/0x15 2026-09-28T00:24:21+03:00
- serial 1180 5/0x18 2026-09-28T00:24:21+03:00
- serial 1181 5/0x17 2026-09-28T00:24:21+03:00
- serial 1182 5/0x15 2026-09-28T00:24:21+03:00
- serial 1183 5/0x16 2026-09-28T00:24:24+03:00
- serial 1184 5/0x18 2026-09-28T00:24:26+03:00
