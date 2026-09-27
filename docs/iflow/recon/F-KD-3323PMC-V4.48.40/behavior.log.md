# behavior

## Digest: own client vs curl --digest

- `GET /ISAPI/System/deviceInfo`: own 200 (401 round trips: 1), curl 200
- `GET /ISAPI/AccessControl/UserInfo/Count?format=json`: own 200 (401 round trips: 1), curl 200
- `POST /ISAPI/AccessControl/AcsEvent?format=json`: own 200 (401 round trips: 1), curl 200
- challenge: `Digest qop="auth", realm="DS-895384e2", nonce="…", stale="false", opaque="", domain="::"`
- nonce sample (decoded base64): `ab60e28d419094b751056dd5a0a81ab3`

## Nonce reuse (pre-emptive auth with a cached challenge)

- request 1: 200, 401 round trips 1, nc=1, 22 ms
- request 2: 200, 401 round trips 0, nc=2, 6 ms
- request 3: 200, 401 round trips 0, nc=3, 9 ms
- request 4: 200, 401 round trips 0, nc=4, 14 ms
- request 5: 200, 401 round trips 0, nc=5, 13 ms
- nc replay (same nc as previous request): 200, 401 round trips 0
- nc reset to 1 on the same nonce: 200, 401 round trips 0
- challenges after the first: none

## Parallel requests

- 2 parallel, separate contexts: 200/40ms, 200/41ms
- 5 parallel sharing one nonce (nc 2..6, sent concurrently): 200(401×0), 200(401×0), 200(401×0), 200(401×0), 200(401×0)
- AcsEvent page + GET time in parallel: 200/155ms, 200/38ms
- keep-alive: `Connection: keep-alive`
- Date header vs server clock: `Mon, 28 Sep 2026 00:19:42 GMT` / server UTC Sun, 27 Sep 2026 21:17:55 GMT

## В3: does every request write a journal event?

- max serialNo: before 1153, after 20 GET with fresh digest skipped, after 20 GET reusing nonce 1153
- major=3 (operation) events: totalMatches before 482 (200 ), after 482
- latest major=3 codes: 3/0x400×1, 3/0x70×2, 3/0x404×1, 3/0x7a×13, 3/0x79×13

## В4: AcsEvent search

- beginSerialNo=1113: 400 statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body, total undefined, got 0: first undefined, last undefined, sorted ascending: true
- beginSerialNo=1113 endSerialNo=3000000000: total 41, got 30, MORE: 1113…1143, ascending: false
- beginSerialNo=top+1 (nothing new): HTTP 200  total 0 NO MATCH
- major:5 with serial range: total 30 (serials not contiguous with a filter: 1113,1118,1119,1120,1121,1126,1127,1128,1129,1134,1133,1135,1137,1136,1139,1138,1140,1141,1143,1142,1144,1146,1145,1147,1149,1148,1150,1152,1151,1153)
- beginSerialNo=1113 endSerialNo=1117: total 5, serials 1113,1114,1115,1116,1117
- no major/minor at all: 400 statusCode=6 subStatusCode=MessageParametersLack errorCode=1610612761 errorMsg=The message parameter is missing, total undefined
- major:0 minor:0: total 1153
- maxResults=30: numOfMatches 30, responseStatusStrg MORE, 136 ms, 4010 bytes
- maxResults=50: numOfMatches 30, responseStatusStrg MORE, 123 ms, 4010 bytes
- maxResults=100: numOfMatches 30, responseStatusStrg MORE, 197 ms, 4010 bytes
- maxResults=1000: numOfMatches 30, responseStatusStrg MORE, 235 ms, 4010 bytes
- paging (searchID kept, position 0 then 10): [1,2,3,4,5,6,7,8,10,11] then [9,12,13,14,15,16,17,18,19,20]
- startTime/endTime offset +03:00: 200 , total 29
- startTime/endTime Z: 200 , total 29
- startTime/endTime no offset: 200 , total 29
- timeReverseOrder: serials in returned order 1153,1151,1152,1150,1148,1149,1147,1145,1146,1144
- time suffixes in events: +03:00

## В13: HTTPS certificate

- protocol TLSv1.3, cipher TLS_AES_128_GCM_SHA256
- subject: `CN=tmp_comm.cert`
- issuer: `CN=tmp_comm.cert` (self-signed: true)
- valid Sep 12 14:03:23 2025 GMT … Sep 11 14:03:22 2035 GMT
- key rsa 2048, signature sha256WithRSAEncryption
- SAN: none; CA flag: false
- fetch with default verification: error: self signed certificate
- fetch with tls.ca = pinned PEM + checkServerIdentity skipped: HTTP 401 (401 expected: no auth)
- fetch pinned to a foreign certificate: rejected (self signed certificate)
- digest over pinned HTTPS: HTTP 200

## Refusals (401 after sending credentials)

- none
