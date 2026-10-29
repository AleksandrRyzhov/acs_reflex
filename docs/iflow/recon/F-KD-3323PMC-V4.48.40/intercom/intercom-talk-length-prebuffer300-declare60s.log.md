# intercom-talk (4 s, mode length, chunk 160 B = 20 ms, prebuffer 300 ms, Content-Length for 60 s)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 55 ms
- PUT audioData (length): HTTP/1.1 200 OK; response headers at 14 ms; sent 32000 of 32000 B in 3701 ms; answer came after 2560 B sent; body sent by 3700 ms, connection closed at 3701 ms; response headers: 
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 167 reads, 30387 B, first after 0 ms, 8154 B/s, max gap 177 ms; read sizes: 160 B×142, 320 B×23, 1 B×1, 306 B×1; level median -56 dBFS, max -15 dBFS; 1 kHz tone in 0 of 189 blocks of 20 ms
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 20 ms
- callStatus after close: idle
