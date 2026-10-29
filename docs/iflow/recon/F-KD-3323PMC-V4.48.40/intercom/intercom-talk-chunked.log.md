# intercom-talk (6 s, mode chunked, chunk 160 B = 20 ms)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 36 ms
- PUT audioData (chunked): (no response, closed); response headers at -1 ms; sent 48000 of 48000 B in 11004 ms; body sent by 6001 ms, connection closed at 11004 ms (our 5 s timeout); response headers: 
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 475 reads, 95681 B, first after 0 ms, 7957 B/s, max gap 175 ms; read sizes: 160 B×350, 320 B×124, 1 B×1
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 31 ms
- callStatus after close: idle
