# overwrite-probe (В32): person `reconlive`, card of 10 digits, week plan 100, template 100; faces are captured on the terminal and kept in memory
- before: persons 1, cards 1, faces 1

## Setup

- setup-weekPlan: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-user: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-card: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- capture photo-1: 13628 bytes JPEG (memory only)
- setup-face: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 99 ms
  - after setup: person name `Recon Live`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100
- attempt baseline: 5/0x15 no person; 5/0x4b reconlive cardOrfaceOrPw; 5/0x4b reconlive cardOrfaceOrPw

## (а) UserInfo/SetUp of an existing person

- a-user-again: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - after SetUp again: person name `Recon Live Two`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100

## (б) the same card to the same person

- b-card-again: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - after the same card: person name `Recon Live Two`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100

## (в) FDSetUp to a person with a face

- c-face-same: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 42 ms
- capture photo-2: 15862 bytes JPEG (memory only)
- c-face-other: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 184 ms
  - after FDSetUp: person name `Recon Live Two`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100
- attempt after-face-replaced: 5/0x16 no person; 5/0x15 no person; 5/0x4b reconlive cardOrfaceOrPw

## (г) ClearPlansCfg with live persons

- d-clearPlans: `PUT /ISAPI/AccessControl/ClearPlansCfg` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- after: persons 1, cards 1, faces 1
  - after ClearPlansCfg: person name `Recon Live Two`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable false, weekPlanNo 0
- attempt template-cleared: 5/0x16 no person

## (д) template back, then UserInfo

- e-weekPlan: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- e-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - after the template: person name `Recon Live Two`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100
- attempt template-back: 5/0x15 no person; 5/0x4b reconlive cardOrfaceOrPw
- e-user: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - after UserInfo: person name `Recon Live`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100
- attempt user-written: 5/0x16 no person

## Cleanup

- cleanup-delete: `PUT /ISAPI/AccessControl/UserInfoDetail/Delete` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- cleanup-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- after cleanup: persons 0, cards 0, faces 0
