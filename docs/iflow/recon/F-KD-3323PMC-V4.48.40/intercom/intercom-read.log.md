# intercom-read (step 173, Д1, Д4)

| Sample | Request | Result | ResponseStatus |
|---|---|---|---|
| read/capabilities | `GET /ISAPI/VideoIntercom/capabilities` | 200 XML (application/xml) |  |
| read/capabilities.alt | `GET /ISAPI/VideoIntercom/capabilities?format=json` | 200 XML (application/json) |  |
| read/deviceId | `GET /ISAPI/VideoIntercom/deviceId` | 200 XML (application/xml) |  |
| read/deviceId.alt | `GET /ISAPI/VideoIntercom/deviceId?format=json` | 200 XML (application/json) |  |
| read/deviceId-capabilities | `GET /ISAPI/VideoIntercom/deviceId/capabilities` | 200 XML (application/xml) |  |
| read/deviceId-capabilities.alt | `GET /ISAPI/VideoIntercom/deviceId/capabilities?format=json` | 200 XML (application/json) |  |
| read/keyCfg | `GET /ISAPI/VideoIntercom/keyCfg` | 200 XML (application/xml) |  |
| read/keyCfg.alt | `GET /ISAPI/VideoIntercom/keyCfg?format=json` | 200 XML (application/json) |  |
| read/keyCfg-1 | `GET /ISAPI/VideoIntercom/keyCfg/1` | 200 XML (application/xml) |  |
| read/keyCfg-1.alt | `GET /ISAPI/VideoIntercom/keyCfg/1?format=json` | 200 XML (application/json) |  |
| read/keyCfg-2 | `GET /ISAPI/VideoIntercom/keyCfg/2` | 200 XML (application/xml) |  |
| read/keyCfg-2.alt | `GET /ISAPI/VideoIntercom/keyCfg/2?format=json` | 200 XML (application/json) |  |
| read/keyCfg-capabilities | `GET /ISAPI/VideoIntercom/keyCfg/capabilities` | 404 XML (application/xml) | statusCode=4 subStatusCode=invalidID errorCode=1073745928 errorMsg=invalidID |
| read/keyCfg-capabilities.alt | `GET /ISAPI/VideoIntercom/keyCfg/capabilities?format=json` | 404 JSON (application/json) | statusCode=4 subStatusCode=invalidID errorCode=1073745928 errorMsg=invalidID |
| read/callPriority | `GET /ISAPI/VideoIntercom/callPriority` | 200 JSON (application/xml) |  |
| read/callPriority.alt | `GET /ISAPI/VideoIntercom/callPriority?format=json` | 200 JSON (application/json) |  |
| read/callPriority-capabilities | `GET /ISAPI/VideoIntercom/callPriority/capabilities` | 404 XML (application/xml) | statusCode=5 subStatusCode=badURLFormat errorCode=1342177283 errorMsg=badURLFormat |
| read/callPriority-capabilities.alt | `GET /ISAPI/VideoIntercom/callPriority/capabilities?format=json` | 200 JSON (application/json) |  |
| read/callCfg | `GET /ISAPI/VideoIntercom/callCfg` | 200 JSON (application/json) |  |
| read/callCfg.alt | `GET /ISAPI/VideoIntercom/callCfg?format=json` | 200 JSON (application/json) |  |
| read/callCfg-capabilities | `GET /ISAPI/VideoIntercom/callCfg/capabilities` | 200 JSON (application/json) |  |
| read/callCfg-capabilities.alt | `GET /ISAPI/VideoIntercom/callCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| read/callSignal-capabilities | `GET /ISAPI/VideoIntercom/callSignal/capabilities` | 200 JSON (application/xml) |  |
| read/callSignal-capabilities.alt | `GET /ISAPI/VideoIntercom/callSignal/capabilities?format=json` | 200 JSON (application/json) |  |
| read/callStatus | `GET /ISAPI/VideoIntercom/callStatus` | 200 JSON (application/xml) |  |
| read/callStatus.alt | `GET /ISAPI/VideoIntercom/callStatus?format=json` | 200 JSON (application/json) |  |
| read/callStatus-capabilities | `GET /ISAPI/VideoIntercom/callStatus/capabilities` | 200 JSON (application/xml) |  |
| read/callStatus-capabilities.alt | `GET /ISAPI/VideoIntercom/callStatus/capabilities?format=json` | 200 JSON (application/json) |  |
| read/callerInfo-capabilities | `GET /ISAPI/VideoIntercom/callerInfo/capabilities` | 200 JSON (application/xml) |  |
| read/callerInfo-capabilities.alt | `GET /ISAPI/VideoIntercom/callerInfo/capabilities?format=json` | 200 JSON (application/json) |  |
| read/operationTime | `GET /ISAPI/VideoIntercom/operationTime` | 200 XML (application/xml) |  |
| read/operationTime.alt | `GET /ISAPI/VideoIntercom/operationTime?format=json` | 200 XML (application/json) |  |
| read/operationTime-capabilities | `GET /ISAPI/VideoIntercom/operationTime/capabilities` | 200 XML (application/xml) |  |
| read/operationTime-capabilities.alt | `GET /ISAPI/VideoIntercom/operationTime/capabilities?format=json` | 404 JSON (application/json) | statusCode=6 subStatusCode=badXmlContent errorCode=1610612739 errorMsg=badXmlContent |
| read/deviceCommunication | `GET /ISAPI/VideoIntercom/deviceCommunication` | 404 JSON (application/json) | statusCode=5 subStatusCode=badURLFormat errorCode=1342177283 errorMsg=badURLFormat |
| read/deviceCommunication.alt | `GET /ISAPI/VideoIntercom/deviceCommunication?format=json` | 200 JSON (application/json) |  |
| read/deviceCommunication-capabilities | `GET /ISAPI/VideoIntercom/deviceCommunication/capabilities` | 404 JSON (application/json) | statusCode=5 subStatusCode=badURLFormat errorCode=1342177283 errorMsg=badURLFormat |
| read/deviceCommunication-capabilities.alt | `GET /ISAPI/VideoIntercom/deviceCommunication/capabilities?format=json` | 200 JSON (application/json) |  |
| read/workStatus | `GET /ISAPI/VideoIntercom/WorkStatus` | 200 XML (application/xml) |  |
| read/workStatus.alt | `GET /ISAPI/VideoIntercom/WorkStatus?format=json` | 200 XML (application/json) |  |
| read/sip | `GET /ISAPI/System/Network/SIP` | 200 XML (application/xml) |  |
| read/sip.alt | `GET /ISAPI/System/Network/SIP?format=json` | 200 XML (application/json) |  |
| read/sip-capabilities | `GET /ISAPI/System/Network/SIP/capabilities` | 200 XML (application/xml) |  |
| read/sip-capabilities.alt | `GET /ISAPI/System/Network/SIP/capabilities?format=json` | 200 XML (application/json) |  |
| read/sip-status | `GET /ISAPI/System/Network/SIP/1/SIPInfo` | 404 XML (application/xml) | statusCode=4 subStatusCode=notSupport errorCode=1073741825 errorMsg=notSupport |
| read/ehome | `GET /ISAPI/System/Network/Ehome` | 200 XML (application/xml) |  |
| read/ehome.alt | `GET /ISAPI/System/Network/Ehome?format=json` | 200 XML (application/json) |  |
| read/ehome-capabilities | `GET /ISAPI/System/Network/Ehome/capabilities` | 200 XML (application/xml) |  |
| read/ehome-capabilities.alt | `GET /ISAPI/System/Network/Ehome/capabilities?format=json` | 200 XML (application/json) |  |
| read/twoWayAudio-channels | `GET /ISAPI/System/TwoWayAudio/channels` | 200 XML (application/xml) |  |
| read/twoWayAudio-channels.alt | `GET /ISAPI/System/TwoWayAudio/channels?format=json` | 200 XML (application/json) |  |
| read/twoWayAudio-channel1 | `GET /ISAPI/System/TwoWayAudio/channels/1` | 200 XML (application/xml) |  |
| read/twoWayAudio-channel1-capabilities | `GET /ISAPI/System/TwoWayAudio/channels/1/capabilities` | 200 XML (application/xml) |  |
| read/twoWayAudio-capabilities | `GET /ISAPI/System/TwoWayAudio/channels/capabilities` | 200 XML (application/xml) |  |
| read/streaming-channels | `GET /ISAPI/Streaming/channels` | 200 XML (application/xml) |  |
| read/streaming-channel101 | `GET /ISAPI/Streaming/channels/101` | 200 XML (application/xml) |  |
| read/streaming-channel101-capabilities | `GET /ISAPI/Streaming/channels/101/capabilities` | 200 XML (application/xml) |  |
| read/streaming-status | `GET /ISAPI/Streaming/status` | 404 XML (application/xml) | statusCode=4 subStatusCode=notSupport errorCode=1073741825 errorMsg=notSupport |
| read/adminAccesses | `GET /ISAPI/Security/adminAccesses` | 200 XML (application/xml) |  |
| read/acsCfg | `GET /ISAPI/AccessControl/AcsCfg?format=json` | 200 JSON (application/json) |  |
