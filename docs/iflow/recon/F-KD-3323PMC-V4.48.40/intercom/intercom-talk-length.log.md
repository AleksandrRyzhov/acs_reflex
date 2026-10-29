# intercom-talk (3 s, mode length, chunk 160 B = 20 ms, prebuffer 300 ms)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 31 ms
- PUT audioData (length): HTTP/1.1 200 OK; response headers at 29 ms; sent 24000 of 24000 B in 7703 ms; answer came after 2720 B sent; body sent by 2700 ms, connection closed at 7702 ms (our 5 s timeout); response headers: 
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 334 reads, 61747 B, first after 0 ms, 7986 B/s, max gap 175 ms; read sizes: 160 B×280, 320 B×52, 1 B×1, 306 B×1; level median -59 dBFS, max -15 dBFS; 1 kHz tone in 0 of 385 blocks of 20 ms
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 23 ms
- callStatus after close: idle
