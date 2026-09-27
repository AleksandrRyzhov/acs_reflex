# read

| Sample | Request | Result | ResponseStatus |
|---|---|---|---|
| system/deviceInfo | `GET /ISAPI/System/deviceInfo` | 200 XML (application/xml) |  |
| system/deviceInfo.alt | `GET /ISAPI/System/deviceInfo?format=json` | 200 XML (application/json) |  |
| system/capabilities | `GET /ISAPI/System/capabilities` | 200 XML (application/xml) |  |
| system/capabilities.alt | `GET /ISAPI/System/capabilities?format=json` | 200 XML (application/json) |  |
| system/time | `GET /ISAPI/System/time` | 200 XML (application/xml) |  |
| system/time.alt | `GET /ISAPI/System/time?format=json` | 200 XML (application/json) |  |
| system/time-capabilities | `GET /ISAPI/System/time/capabilities` | 200 XML (application/xml) |  |
| system/time-capabilities.alt | `GET /ISAPI/System/time/capabilities?format=json` | 200 XML (application/json) |  |
| system/time-ntpServers | `GET /ISAPI/System/time/ntpServers` | 200 XML (application/xml) |  |
| system/network-interfaces | `GET /ISAPI/System/Network/interfaces` | 200 XML (application/xml) |  |
| system/network-interfaces.alt | `GET /ISAPI/System/Network/interfaces?format=json` | 200 XML (application/json) |  |
| system/network-interface1-ipAddress | `GET /ISAPI/System/Network/interfaces/1/ipAddress` | 200 XML (application/xml) |  |
| system/network-interface1-ipAddress.alt | `GET /ISAPI/System/Network/interfaces/1/ipAddress?format=json` | 200 XML (application/json) |  |
| system/network-interface1-ipAddress-capabilities | `GET /ISAPI/System/Network/interfaces/1/ipAddress/capabilities` | 404 XML (application/xml) | statusCode=4 subStatusCode=notSupport errorCode=1073741825 errorMsg=notSupport |
| system/network-capabilities | `GET /ISAPI/System/Network/capabilities` | 200 XML (application/xml) |  |
| system/security-capabilities | `GET /ISAPI/Security/capabilities` | 200 XML (application/xml) |  |
| system/deviceLanguage | `GET /ISAPI/System/DeviceLanguage` | 200 XML (application/xml) |  |
| system/deviceLanguage.alt | `GET /ISAPI/System/DeviceLanguage?format=json` | 200 XML (application/json) |  |
| system/deviceLanguage-capabilities | `GET /ISAPI/System/DeviceLanguage/capabilities` | 200 XML (application/xml) |  |
| system/deviceLanguage-capabilities.alt | `GET /ISAPI/System/DeviceLanguage/capabilities?format=json` | 200 XML (application/json) |  |
| acs/capabilities | `GET /ISAPI/AccessControl/capabilities` | 200 XML (application/xml) |  |
| acs/capabilities.alt | `GET /ISAPI/AccessControl/capabilities?format=json` | 200 XML (application/json) |  |
| acs/acsCfg | `GET /ISAPI/AccessControl/AcsCfg?format=json` | 200 JSON (application/json) |  |
| acs/acsCfg.alt | `GET /ISAPI/AccessControl/AcsCfg` | 200 JSON (application/json) |  |
| acs/acsCfg-capabilities | `GET /ISAPI/AccessControl/AcsCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| acs/acsCfg-capabilities.alt | `GET /ISAPI/AccessControl/AcsCfg/capabilities` | 200 JSON (application/json) |  |
| acs/acsWorkStatus | `GET /ISAPI/AccessControl/AcsWorkStatus?format=json` | 200 JSON (application/json) |  |
| acs/acsWorkStatus.alt | `GET /ISAPI/AccessControl/AcsWorkStatus` | 200 JSON (application/json) |  |
| acs/deployInfo | `GET /ISAPI/AccessControl/DeployInfo` | 200 XML (application/xml) |  |
| acs/deployInfo.alt | `GET /ISAPI/AccessControl/DeployInfo?format=json` | 200 XML (application/json) |  |
| acs/deployInfo-capabilities | `GET /ISAPI/AccessControl/DeployInfo/capabilities` | 200 XML (application/xml) |  |
| acs/deployInfo-capabilities.alt | `GET /ISAPI/AccessControl/DeployInfo/capabilities?format=json` | 200 XML (application/json) |  |
| users/capabilities | `GET /ISAPI/AccessControl/UserInfo/capabilities?format=json` | 200 JSON (application/json) |  |
| users/capabilities.alt | `GET /ISAPI/AccessControl/UserInfo/capabilities` | 200 JSON (application/json) |  |
| users/count | `GET /ISAPI/AccessControl/UserInfo/Count?format=json` | 200 JSON (application/json) |  |
| users/count.alt | `GET /ISAPI/AccessControl/UserInfo/Count` | 200 JSON (application/json) |  |
| users/search | `POST /ISAPI/AccessControl/UserInfo/Search?format=json` | 200 JSON (application/json) |  |
| users/delete-capabilities | `GET /ISAPI/AccessControl/UserInfoDetail/Delete/capabilities?format=json` | 200 JSON (application/json) |  |
| users/delete-capabilities.alt | `GET /ISAPI/AccessControl/UserInfoDetail/Delete/capabilities` | 200 JSON (application/json) |  |
| users/clearPlansCfg-capabilities | `GET /ISAPI/AccessControl/ClearPlansCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| users/clearPlansCfg-capabilities.alt | `GET /ISAPI/AccessControl/ClearPlansCfg/capabilities` | 200 JSON (application/json) |  |
| cards/capabilities | `GET /ISAPI/AccessControl/CardInfo/capabilities?format=json` | 200 JSON (application/json) |  |
| cards/capabilities.alt | `GET /ISAPI/AccessControl/CardInfo/capabilities` | 200 JSON (application/json) |  |
| cards/count | `GET /ISAPI/AccessControl/CardInfo/Count?format=json` | 200 JSON (application/json) |  |
| cards/search | `POST /ISAPI/AccessControl/CardInfo/Search?format=json` | 200 JSON (application/json) |  |
| cards/captureCardInfo-capabilities | `GET /ISAPI/AccessControl/CaptureCardInfo/capabilities?format=json` | 200 JSON (application/json) |  |
| cards/captureCardInfo-capabilities.alt | `GET /ISAPI/AccessControl/CaptureCardInfo/capabilities` | 200 JSON (application/json) |  |
| faces/fdlib | `GET /ISAPI/Intelligent/FDLib?format=json` | 200 JSON (application/json) | statusCode=1 subStatusCode=ok |
| faces/fdlib.alt | `GET /ISAPI/Intelligent/FDLib` | 404 XML (application/xml) | statusCode=4 subStatusCode=notSupport errorCode=1073741825 errorMsg=notSupport |
| faces/fdlib-capabilities | `GET /ISAPI/Intelligent/FDLib/capabilities?format=json` | 200 JSON (application/json) | statusCode=1 subStatusCode=ok |
| faces/fdlib-capabilities.alt | `GET /ISAPI/Intelligent/FDLib/capabilities` | 200 JSON (application/json) | statusCode=1 subStatusCode=ok |
| faces/fdlib-count | `GET /ISAPI/Intelligent/FDLib/Count?format=json` | 200 JSON (application/json) | statusCode=1 subStatusCode=ok |
| faces/fdsearch | `POST /ISAPI/Intelligent/FDLib/FDSearch?format=json` | 200 JSON (application/json) | statusCode=1 subStatusCode=ok |
| faces/faceRecognizeMode | `GET /ISAPI/AccessControl/FaceRecognizeMode?format=json` | 200 JSON (application/json) |  |
| faces/faceRecognizeMode.alt | `GET /ISAPI/AccessControl/FaceRecognizeMode` | 200 JSON (application/json) |  |
| faces/faceRecognizeMode-capabilities | `GET /ISAPI/AccessControl/FaceRecognizeMode/capabilities?format=json` | 200 JSON (application/json) |  |
| faces/faceRecognizeMode-capabilities.alt | `GET /ISAPI/AccessControl/FaceRecognizeMode/capabilities` | 200 JSON (application/json) |  |
| faces/captureFaceData-capabilities | `GET /ISAPI/AccessControl/CaptureFaceData/capabilities` | 200 XML (application/xml) |  |
| faces/captureFaceData-capabilities.alt | `GET /ISAPI/AccessControl/CaptureFaceData/capabilities?format=json` | 200 XML (application/json) |  |
| plans/weekPlan-capabilities | `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| plans/weekPlan-capabilities.alt | `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/capabilities` | 200 JSON (application/xml) |  |
| plans/template-capabilities | `GET /ISAPI/AccessControl/UserRightPlanTemplate/capabilities?format=json` | 200 JSON (application/json) |  |
| plans/template-capabilities.alt | `GET /ISAPI/AccessControl/UserRightPlanTemplate/capabilities` | 200 JSON (application/xml) |  |
| plans/weekPlan-1 | `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/1?format=json` | 200 JSON (application/json) |  |
| plans/weekPlan-1.alt | `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/1` | 200 JSON (application/xml) |  |
| plans/template-1 | `GET /ISAPI/AccessControl/UserRightPlanTemplate/1?format=json` | 200 JSON (application/json) |  |
| plans/template-1.alt | `GET /ISAPI/AccessControl/UserRightPlanTemplate/1` | 200 JSON (application/xml) |  |
| plans/weekPlan-2 | `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/2?format=json` | 200 JSON (application/json) |  |
| plans/template-2 | `GET /ISAPI/AccessControl/UserRightPlanTemplate/2?format=json` | 200 JSON (application/json) |  |
| plans/holidayGroup-capabilities | `GET /ISAPI/AccessControl/UserRightHolidayGroupCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| events/acsEvent-capabilities | `GET /ISAPI/AccessControl/AcsEvent/capabilities?format=json` | 200 JSON (application/json) |  |
| events/acsEvent-capabilities.alt | `GET /ISAPI/AccessControl/AcsEvent/capabilities` | 200 JSON (application/json) |  |
| events/acsEventTotalNum-capabilities | `GET /ISAPI/AccessControl/AcsEventTotalNum/capabilities?format=json` | 200 JSON (application/json) |  |
| events/acsEventTotalNum | `POST /ISAPI/AccessControl/AcsEventTotalNum?format=json` | 200 JSON (application/json) |  |
| events/storageCfg | `GET /ISAPI/AccessControl/AcsEvent/StorageCfg?format=json` | 200 JSON (application/json) |  |
| events/storageCfg.alt | `GET /ISAPI/AccessControl/AcsEvent/StorageCfg` | 200 JSON (application/json) |  |
| events/storageCfg-capabilities | `GET /ISAPI/AccessControl/AcsEvent/StorageCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| events/storageCfg-capabilities.alt | `GET /ISAPI/AccessControl/AcsEvent/StorageCfg/capabilities` | 200 JSON (application/json) |  |
| events/eventOptimizationCfg | `GET /ISAPI/AccessControl/EventOptimizationCfg?format=json` | 200 JSON (application/json) |  |
| events/subscribeEventCap | `GET /ISAPI/Event/notification/subscribeEventCap` | 200 XML (application/xml) |  |
| events/subscribeEventCap.alt | `GET /ISAPI/Event/notification/subscribeEventCap?format=json` | 200 XML (application/json) |  |
| events/httpHosts-capabilities | `GET /ISAPI/Event/notification/httpHosts/capabilities` | 200 XML (application/xml) |  |
| door/param-1 | `GET /ISAPI/AccessControl/Door/param/1` | 200 XML (application/xml) |  |
| door/param-1.alt | `GET /ISAPI/AccessControl/Door/param/1?format=json` | 200 XML (application/json) |  |
| door/param-1-capabilities | `GET /ISAPI/AccessControl/Door/param/1/capabilities` | 200 XML (application/xml) |  |
| door/param-1-capabilities.alt | `GET /ISAPI/AccessControl/Door/param/1/capabilities?format=json` | 200 XML (application/json) |  |
| door/remoteControl-capabilities | `GET /ISAPI/AccessControl/RemoteControl/door/capabilities` | 200 XML (application/xml) |  |
| door/remoteControl-capabilities.alt | `GET /ISAPI/AccessControl/RemoteControl/door/capabilities?format=json` | 200 XML (application/json) |  |
| door/cardReaderCfg-1 | `GET /ISAPI/AccessControl/CardReaderCfg/1?format=json` | 200 JSON (application/json) |  |
| door/cardReaderCfg-capabilities | `GET /ISAPI/AccessControl/CardReaderCfg/capabilities?format=json` | 200 JSON (application/json) |  |
| door/lockType | `GET /ISAPI/AccessControl/Configuration/lockType?format=json` | 200 JSON (application/json) |  |
| door/verifyWeekPlan-1 | `GET /ISAPI/AccessControl/VerifyWeekPlanCfg/1?format=json` | 200 JSON (application/json) |  |
| door/verifyPlanTemplate-1 | `GET /ISAPI/AccessControl/VerifyPlanTemplate/1?format=json` | 200 JSON (application/json) |  |
| door/cardReaderPlan-1 | `GET /ISAPI/AccessControl/CardReaderPlan/1?format=json` | 200 JSON (application/json) |  |
| system/mutexFunction-capabilities | `GET /ISAPI/System/mutexFunction/capabilities?format=json` | 404 JSON (application/json) | statusCode=4 subStatusCode=notSupport errorCode=1073741825 errorMsg=notSupport |
