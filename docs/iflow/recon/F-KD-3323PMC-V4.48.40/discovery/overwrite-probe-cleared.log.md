# overwrite-probe (В32): person `reconlive`, card of 10 digits, week plan 100, template 100; faces are captured on the terminal and kept in memory
- before: persons 1, cards 1, faces 0

## Setup

- setup-weekPlan: `PUT /ISAPI/AccessControl/UserRightWeekPlanCfg/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-user: `PUT /ISAPI/AccessControl/UserInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- setup-card: `PUT /ISAPI/AccessControl/CardInfo/SetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- capture photo-1: 15208 bytes JPEG (memory only)
- setup-face: `PUT /ISAPI/Intelligent/FDLib/FDSetUp` → 200 JSON (application/json) statusCode=1 subStatusCode=ok, 115 ms
  - after setup: person name `Recon Live`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable true, weekPlanNo 100
- attempt baseline: 5/0x4b reconlive cardOrfaceOrPw

## (г) ClearPlansCfg with live persons — attempts only

- d-clearPlans: `PUT /ISAPI/AccessControl/ClearPlansCfg` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
  - after ClearPlansCfg: person name `Recon Live`, RightPlan 100, numOfCard 1, numOfFace 1; cards 1 (same number: true); faces 1; template 100: enable false, weekPlanNo 0
- attempt template-cleared: 5/0x1c no person

## Cleanup

- cleanup-delete: `PUT /ISAPI/AccessControl/UserInfoDetail/Delete` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- cleanup-template: `PUT /ISAPI/AccessControl/UserRightPlanTemplate/100` → 200 JSON (application/json) statusCode=1 subStatusCode=ok
- after cleanup: persons 0, cards 0, faces 0

## Журнал терминала (`AcsEvent`, major 5) — прочитан отдельно

Скрипт упал на таймауте опроса после уборки (уборка прошла), поэтому попытки после `ClearPlansCfg` сняты из журнала
терминала напрямую. Время — терминала (после сброса пояс `CST-8`, цифры местные). Шум двери (`0x15`/`0x16` замок,
`0x1c` дверь не закрыта вовремя) — не попытки.

| № | Код | Время | Человек | Что |
|---|---|---|---|---|
| 96 | `5/0x4b` | 16:24:57 | `reconlive` | контрольный проход — **пустил** |
| — | — | — | — | `ClearPlansCfg` (`userRightWeekPlan`, `userRightTemplate`): шаблон 100 `enable false`, `weekPlanNo 0`; `RightPlan` человека — по-прежнему `100` |
| 101 | `5/0x1c` | 16:25:33 | — | дверь не закрыта вовремя (после прохода №96) |
| 102 | `5/0x7` | 16:26:09 | `reconlive` | **отказ «вне расписания»** — лицо узнано |
| 104 | `5/0x7` | 16:26:14 | `reconlive` | то же |
| 107 | `5/0x7` | 16:26:18 | `reconlive` | то же |

Тот же `0x7` — у человека, чей `RightPlan` терминал молча выбросил (шаблон 1024, номера 61–69 того же журнала): без
действующего шаблона терминал не пускает.
