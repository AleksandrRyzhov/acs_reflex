# intercom-talk (4 s as 4 beeps of 0.5 s, mode length, chunk 160 B = 20 ms, prebuffer 300 ms)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 16 ms
- PUT audioData (length): HTTP/1.1 200 OK; response headers at 19 ms; sent 32000 of 32000 B in 8702 ms; answer came after 2560 B sent; body sent by 3700 ms, connection closed at 8702 ms (our 5 s timeout); response headers: 
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 385 reads, 70067 B, first after 0 ms, 8042 B/s, max gap 153 ms; read sizes: 160 B×330, 320 B×53, 1 B×1, 306 B×1; level median -58 dBFS, max -15 dBFS; 1 kHz tone in 0 of 437 blocks of 20 ms
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 12 ms
- callStatus after close: idle
