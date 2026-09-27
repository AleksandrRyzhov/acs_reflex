# write

Test objects: employeeNo `recon…` (no hyphen), week plan 128, template 1024. Pins are never shown.


## В7: week plans and templates

- weekPlan-128-full: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- weekPlan-128-readback: `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) 
  - readback: Mon [08:00:00-12:00:00, 12:00:00-18:00:00, 18:00:00-24:00:00]; Tue [00:00:00-02:00:00, 03:00:00-05:00:00, 06:00:00-08:00:00, 09:00:00-11:00:00, 12:00:00-14:00:00, 15:00:00-17:00:00, 18:00:00-20:00:00, 21:00:00-23:00:00]; Wed [00:00:00-24:00:00]; Thu [09:00:00-17:30:30]
- weekPlan-128-partial: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- weekPlan-128-partial-readback: `GET /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) 
  - after partial PUT (Friday only): Mon []; Tue []; Wed []; Thu []; Fri [10:00:00-11:00:00]
- weekPlan-128-overlap: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- weekPlan-128-always: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- weekPlan-129-out-of-range: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/129` → 400 JSON (application/json) statusCode=4 subStatusCode=invalidID errorCode=1073745928 errorMsg=invalidID
- template-1024-cyr32: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1024` → 400 JSON (application/json) statusCode=6 subStatusCode=beyondARGSRangeLimit errorCode=1610612773 errorMsg=templateName
- template-1024-readback: `GET /ISAPI/AccessControl/UserRightPlanTemplate/1024` → 200 JSON (application/json) 
  - template name sent 32 Cyrillic chars (64 bytes), read back 0 chars / 0 bytes
- template-1024-short: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1024` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- template-1025-out-of-range: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1025` → 400 JSON (application/json) statusCode=4 subStatusCode=invalidID errorCode=1073745928 errorMsg=invalidID
- template-1-same: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- weekPlan-1-same: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/1` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- template-1-other-plan: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- template-1-other-plan-readback: `GET /ISAPI/AccessControl/UserRightPlanTemplate/1` → 200 JSON (application/json) 
  - template 1 weekPlanNo after change: 128
- template-1-restore: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1` → 200 JSON (application/json) statusCode=1 subStatusCode=ok

## В8: UserInfo

- user-name-cyr64: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 64 chars / 128 bytes; read back 64 chars / 128 bytes; identical: true
- user-name-cyr65: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-name-lat128: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 128 chars / 128 bytes; read back 128 chars / 128 bytes; identical: true
- user-name-lat129: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-name-forbidden: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 25 chars / 33 bytes; read back 25 chars / 33 bytes; identical: true
- user-name-yo-dash: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 24 chars / 45 bytes; read back 24 chars / 45 bytes; identical: true
- user-employeeNo-33: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-employeeNo-cyrillic: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-employeeNo-hyphen: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-employeeNo-underscore: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-employeeNo-upper: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 4 chars / 8 bytes; read back 4 chars / 8 bytes; identical: true
- user-employeeNo-digits: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - sent 4 chars / 8 bytes; read back 4 chars / 8 bytes; identical: true
- employeeNo-cleanup-delete: `PUT /ISAPI/AccessControl/UserInfoDetail/Delete` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
  - DeleteProcess: `{
	"statusCode":	4,
	"statusString":	"Invalid Operation",
	"subStatusCode":	"tas` after 1 polls, 26 ms
- user-valid-offset: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- user-valid-2037: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - Valid read back: 2000-01-01T00:00:00 … 2037-12-31T23:59:59; RightPlan 

### Pin (plain `password` field)

- pin-set-a: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - readback of A: same as sent (plain text)
- pin-duplicate-b: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - readback of B: same as sent (plain text)
- pin-omitted-a: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - A after SetUp without password field: same as sent (plain text)
- pin-empty-a: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - A after SetUp with password "": empty
- pin-too-short: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- pin-too-long: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- pin-set-a-again: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- user-b-no-pin: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- user-a-setup-twice: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- user-missing-template: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- user-b-restore: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok

## В9: cards

- card-leading-zeros: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- card-20-digits: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- card-21-digits: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
- card-hex-letters: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - cards of A read back: 0012345678, 98765432109876543210, AB12CD34
- card-taken-by-a: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 400 JSON (application/json) statusCode=6 subStatusCode=badJsonContent errorCode=1610612759 errorMsg=JSON message error: 1. The message has only URL and no message body
  - cards of B after trying A's card: none
- card-setup-twice: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- card-delete-by-employee: `PUT /ISAPI/AccessControl/CardInfo/Delete` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - cards of A after delete by employeeNo: none
- card-b-card: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - B takes the freed card: 0012345678

## В10: face upload (with-existing-people)

- image: 381373 bytes JPEG
- face-a: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` multipart (381373 bytes) → connection error `The socket connection was closed unexpectedly. For more information, pass `verbo` after 350 ms
- face-a-again: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` multipart (381373 bytes) → connection error `The socket connection was closed unexpectedly. For more information, pass `verbo` after 360 ms
- face-b-same-photo: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` multipart (381373 bytes) → connection error `The socket connection was closed unexpectedly. For more information, pass `verbo` after 182 ms
- face-not-a-face: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` multipart → 400 JSON (application/json) statusCode=6 subStatusCode=SubpicAnalysisModelingError errorCode=1610612791 errorMsg=saveFacePic, 64 ms
- small image: 29180 bytes
- face-a-small: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` multipart → 400 JSON (application/json) statusCode=4 subStatusCode=alreadyExistThisFace errorCode=1073782792 errorMsg=saveFacePic, 243 ms
- FDSearch by FPID of A: statusCode=1 subStatusCode=ok, numOfMatches 0

## В11: delete by employeeNo with progress

- delete-b-delete: `PUT /ISAPI/AccessControl/UserInfoDetail/Delete` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - DeleteProcess: `success` after 2 polls, 538 ms
  - person B after delete: gone
  - cards of B after delete: 0

## Cleanup

- cleanup-delete: `PUT /ISAPI/AccessControl/UserInfoDetail/Delete` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - DeleteProcess: `success` after 2 polls, 555 ms
- cleanup-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/1024` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- cleanup-weekPlan: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/128` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
