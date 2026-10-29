# intercom-talk (8 s, mode length, chunk 160 B = 20 ms)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 31 ms
- open-second: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 400 XML (application/xml) statusCode=4 subStatusCode=invalidOperation errorCode=1073741830 errorMsg=invalidOperation, sessionId absent, 28 ms
- +3s during talk: remote door open → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 101 ms
- PUT audioData (length): HTTP/1.1 200 OK; response headers at 8 ms; sent 64000 of 64000 B in 13003 ms; answer came after 160 B sent; body sent by 8000 ms, connection closed at 13002 ms (our 5 s timeout); response headers: 
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 530 reads, 102067 B, first after 0 ms, 7828 B/s, max gap 177 ms; read sizes: 160 B×422, 320 B×106, 321 B×1, 306 B×1
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 24 ms
- callStatus after close: idle
