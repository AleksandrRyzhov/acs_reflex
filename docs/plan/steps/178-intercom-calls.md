# Шаг 178. Входящий вызов (сервер)

**Этап:** 6, фаза T · **Зависит от:** [176] · **Тип:** серверный

## Цель

Посетитель нажал кнопку вызова — сервер за ≤ 1 с знает, что терминал «звонит», сообщает операторам с правом;
первый ответивший берёт вызов, остальные видят, кто ответил; пропущенный вызов остаётся в журнале.

Прочитай: **итоги разведки шага 173** — [stage6, «Итоги разведки»](../stage6-intercom.md#итоги-разведки-шаг-173) и
[README разведки, «Домофония»](../../iflow/recon/F-KD-3323PMC-V4.48.40/README.md#домофония-шаг-173), Д2, Д3, Д11;
образцы `docs/iflow/recon/F-KD-3323PMC-V4.48.40/intercom/call*/`; [ADR-0033](../../adr/0033-intercom-operator-media.md),
п. 9; `devices/events/event-stream.ts` (поток событий), `DeviceEventStreams`.

> Задание переписано 2026-10-29 по итогам разведки (вариант А подтверждён). Главное отличие от первой редакции:
> **`callStatus` терминала во время вызова центра всегда `idle`** — подтверждать и опрашивать вызов по нему нельзя.
> Состояние вызова видно только по событиям потока и по нашим собственным командам.

## Как ведёт себя терминал (шаг 173)

| Что | Как |
|---|---|
| Звонок | Часть потока `subscribeEvent` — JSON `eventType: "voiceTalkEvent"`, `VoiceTalkEvent.cmdType: "request"`, `target.unitType: "center"`; **без `serialNo`**. Одновременно в журнале — `5/0x33` «Call Center» |
| Никто не ответил | Гудок ~`callPriority.timeout` (60 с на тестовом терминале), затем `voiceTalkEvent` `cmdType: "cancel"` (через ~64 с после `request`); в журнал не пишется |
| Ответ, сброс, отбой | `PUT /ISAPI/VideoIntercom/callSignal?format=json`, тело `{"CallSignal":{"cmdType":"answer"\|"reject"\|"hangUp"}}`, 200 `ok`. После них событий в потоке **нет** |
| Разговор после ответа | Тот же `TwoWayAudio` шага 176 (проверено: гудки после `answer` услышаны) |
| Без открытой подписки | Терминал пишет «ошибка вызова», никакого события — вызов работает, только пока `DeviceEventStreams` держит поток |
| Кадр при вызове | Не приходит (Д11) |

## 1. Распознавание вызова

- Разбор потока `DeviceEventStreams`: часть `voiceTalkEvent` — **не событие журнала** (у неё нет `serialNo`; курсор
  `AcsEvent` и запись в `events` её не касаются — CLAUDE.md, «Устройства», п. 7). Проверь, что такая часть сейчас не
  роняет разбор и не будит выборку журнала зря; добавь сигнал `onCallSignal(deviceId, cmdType)` — как поток сейчас
  будит приём журнала.
- `request` → `IntercomCalls.ringing(deviceId)`; `cancel` → `IntercomCalls.cancelled(deviceId)`. Остальные `cmdType`
  — в лог разбора (тип, без тела) и игнор.
- **Досланные части** (при переподключении терминал досылает недоставленное): `request` с `currentEvent: false` звонок
  не начинает, `cancel` с `currentEvent: false` — применяется (закрывает висящий `ringing`). Поле `currentEvent` у
  досланного `voiceTalkEvent` разведкой не видено — в тесте оба случая, в «Открытые хвосты» — проверить на приёмке 181.
- `callStatus` и `callerInfo` **не используются** (всегда `idle`).
- Код события вызова в журнале `5/0x33` — в каталог кодов (`access-catalog.ts`): новая категория `intercom` «Домофон»
  (название «Вызов центра», `severity: 'info'`, `storedByDefault: true`) — вызов виден в журнале строкой терминала.

## 2. `IntercomCalls` — состояние в памяти

```
idle → ringing(startedAt) → answering(byUserId) → answered(byUserId, byName, talkId) → ended(reason)
answering → ringing   (терминал не принял answer)
ringing → missed      (voiceTalkEvent cancel / страховочный таймер)
ringing → rejected(byUserId)
```

- **Первый ответивший** — проверка и смена состояния синхронно в одном тике (без `await` между проверкой и записью):
  второй получает `intercom.callAlreadyAnswered` с именем.
- `answer`: состояние `answering` (синхронно) → `callSignal answer` (`DeviceLane`, приоритет `door`) → `answered` →
  `IntercomTalks.start` для ответившего (разговор шага 176). Отказ терминала или сеть — обратно в `ringing`, оператору
  — `intercom.deviceUnavailable`; другие операторы снова могут ответить.
- `reject`: `callSignal reject` → `rejected` (терминал показывает «линия занята»).
- `hangUp`: `callSignal hangUp` + `IntercomTalks.stop` → `ended`. Кнопка «Завершить» в окне (шаг 177) во время вызова —
  тоже `hangUp`.
- **Разговор кончился сам** (автозавершение шага 176: тишина 10 с, `talkTime`, закрытый поток оператора, отзыв права,
  устройство отключилось) — сервер сам шлёт `hangUp` и переводит вызов в `ended`: терминал о конце отвеченного вызова
  не сообщает, а кладёт ли трубку сам по `talkTime` — не проверено.
- **Страховочный таймер** `ringing`: 130 с (больше максимума `callPriority.timeout` из возможностей терминала — 120 с) —
  если `cancel` потерялся (обрыв потока), вызов становится `missed`.
- **Повторный `request` при `ringing`** того же устройства — тот же вызов (не новый); при `answered` — в лог и игнор.
- Поток событий устройства оборвался во время `ringing` — состояние держится до `cancel` (досланного) или таймера.
- Перезапуск сервера во время вызова — состояние теряется; терминал сам сбросит вызов по таймауту (записать в
  `docs/modules/intercom.md`).

## 3. API

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /intercom/calls/active` | `intercom.use` | `IntercomCallView[]` — звонящие и идущие разговоры: устройство, имя, размещение, состояние, начало, кто ответил |
| `POST /intercom/calls/:deviceId/answer` | `intercom.use` | `{ talkId }` |
| `POST /intercom/calls/:deviceId/reject` | `intercom.use` | 204 |
| `POST /intercom/calls/:deviceId/hangup` | `intercom.use` | 204 |
| `GET /intercom/calls/missed?since=` | `intercom.use` | пропущенные за ≤ 7 дней — из журнала (`type = 'intercom.callMissed'`) |

## 4. Журнал и SSE

- Аудит: `intercom.callAnswered` (оператор, устройство, сколько звонил), `intercom.callRejected`,
  `intercom.callMissed` (`actor: null`, сколько звонил), `intercom.callEnded` (длительность разговора, причина).
  Шаблоны — с именем устройства; `requiredPermission: 'intercom.use'`.
- Транзитный SSE `intercom.call { deviceId }` на каждое изменение состояния — **без троттлинга до 1 с** для `ringing`
  (звонок не ждёт), остальные — общий троттлинг. В каталоге транзитных — `requiredPermission: 'intercom.use'`.
  Клиент перечитывает `GET /intercom/calls/active` (`SSE_INVALIDATION_MAP`).

## Фейковый терминал

`startFakeIsapiDevice` учится «звонить» по образцам разведки: `ring()` — часть `voiceTalkEvent` `request` в поток +
строка `5/0x33` в журнал; `cancelCall()` — часть `cancel`; досланные части с `currentEvent: false` при
переподключении; `PUT callSignal` — 200 и запись команды (`callSignals`); `callStatus` всегда `idle`.

## Тесты

`intercom-calls.e2e.spec.ts` (фейковый ISAPI-терминал):

- «voiceTalkEvent request → ringing ≤ 1 с, SSE-кадр только операторам с intercom.use»;
- «часть voiceTalkEvent не пишется в events и не сдвигает курсор журнала»;
- «первый answer — talkId и callSignal answer на терминале, второй — 409 с именем ответившего»;
- «answer отклонён терминалом — снова ringing, другой оператор может ответить»;
- «reject → callSignal reject на терминале, rejected»;
- «cancel без ответа → missed и запись журнала со временем звонка»;
- «cancel потерян — missed по страховочному таймеру»;
- «досланный request (currentEvent: false) не звонит; досланный cancel закрывает ringing»;
- «hangup завершает разговор и вызов»; «разговор завершился сам (тишина) — callSignal hangUp на терминале»;
- «строка терминала 5/0x33 появляется в журнале с категорией «Домофон»»;
- «missed — список за период».

## Ограничения

- Звонок «терминал → монитор» не делается (шаг 182, отложен).
- Состояние вызова — только в памяти.
- `callStatus` не опрашивается (бесполезен и лишняя нагрузка на терминал).

## После

- `docs/modules/intercom.md` — вызов: схема состояний (`mermaid`), признаки вызова у терминала, API.
- `[x]` в PROGRESS, заметка, коммит.
