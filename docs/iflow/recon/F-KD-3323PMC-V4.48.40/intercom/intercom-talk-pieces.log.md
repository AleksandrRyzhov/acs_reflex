# intercom-talk (6 s, mode pieces, chunk 160 B = 20 ms)

- channel 1: 200 XML (application/xml); audioCompressionType `G.711ulaw`, enabled `false`
- open: `PUT /ISAPI/System/TwoWayAudio/channels/1/open` → 200 XML (application/xml) , sessionId present, 20 ms
- audioData pieces of 4000 B: 200 statusCode=4 subStatusCode=invalidOperation errorCode=1073741830 errorMsg=invalidOperation ×1, 400 statusCode=4 subStatusCode=invalidOperation errorCode=1073741830 errorMsg=invalidOperation ×11
- GET audioData (terminal microphone, nothing kept): HTTP 200, `application/octem-strem`, transfer-encoding `-`; 414 reads, 80307 B, first after 0 ms, 8022 B/s, max gap 166 ms; read sizes: 160 B×326, 320 B×86, 321 B×1, 306 B×1
- close: `PUT /ISAPI/System/TwoWayAudio/channels/1/close` → 200 XML (application/xml) statusCode=1 subStatusCode=ok, 14 ms
- callStatus after close: idle
