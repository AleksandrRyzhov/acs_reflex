# Шаг 178. Входящий вызов (сервер)

**Этап:** 6, фаза T · **Зависит от:** [176] · **Тип:** серверный

## Цель

Посетитель нажал кнопку вызова — сервер за ≤ 1 с знает, что терминал «звонит», сообщает операторам с правом;
первый ответивший берёт вызов, остальные видят, кто ответил; пропущенный вызов остаётся в журнале.

Прочитай: **итоги разведки шага 173** (Д2, Д3, Д11; выбранный вариант А или Б); [ADR-0033](../../adr/0033-intercom-operator-media.md),
п. 9; `devices/events/event-stream.ts` (поток событий), `DeviceEventStreams`.

## Вариант Б (вызов «центра» до сервера не доходит)

Если разведка выбрала Б — делается только п. 5 ниже в упрощённом виде: терминал пишет событие нажатия кнопки
(код из Д2) → транзитный SSE `intercom.call` с состоянием `pressed` → у операторов — уведомление «Нажата кнопка
вызова на «Главный вход»» с кнопкой «Открыть видео» (шаг 179), запись в журнал — строкой терминала (каталог кодов).
Пункты 1–4 не делаются, в PROGRESS у шага — «вариант Б». Дальше — вариант А.

## 1. Распознавание вызова

- Поток событий терминала уже открыт (`DeviceEventStreams`). По образцу разведки (Д2) — признак вызова в части
  потока (тип события, поля). Добавь в разбор потока **сигнал** `onCallSignal(deviceId, kind)` — как сейчас поток
  будит приём журнала (поток — только сигнал, CLAUDE.md, «Устройства», п. 7: журнал по-прежнему пишет выборка
  `AcsEvent`).
- Сигнал «звонок» → `IntercomCalls.ringing(deviceId)` → подтверждение `GET /ISAPI/VideoIntercom/callStatus`
  (через `DeviceLane`, приоритет `door`) и опрос раз в 1 с, пока состояние `ring`/`onCall`.
- Код события вызова в журнале (из Д2) — в каталог кодов (`access-catalog.ts`): новая категория `intercom`
  «Домофон» (название, `severity: 'info'`, `storedByDefault: true`) — вызов виден в журнале как строка терминала.

## 2. `IntercomCalls` — состояние в памяти

```
idle → ringing(startedAt) → answered(byUserId, byName, talkId?) → ended(reason)
ringing → missed (bellTimeout / callStatus = idle без ответа / 90 с)
ringing → rejected(byUserId)
```

- **Первый ответивший** — проверка и смена состояния синхронно в одном тике (без `await` между проверкой и записью):
  второй получает `intercom.callAlreadyAnswered` с именем.
- `answer`: `callSignal answer` (`DeviceLane`, `door`) → `answered` → сразу `IntercomTalks.start` для ответившего
  (разговор шага 176), если разведка показала, что звук идёт через `TwoWayAudio`; иначе — как в разведке.
- `reject`: `callSignal reject` → `rejected`. `hangUp`: `callSignal hangUp` + `IntercomTalks.stop` → `ended`.
- Завершение разговора кнопкой «Завершить» в окне (шаг 177) во время вызова — тоже `hangUp`.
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
  `intercom.callMissed` (`actor: null`), `intercom.callEnded` (длительность разговора). Шаблоны — с именем
  устройства; `requiredPermission: 'intercom.use'`.
- Транзитный SSE `intercom.call { deviceId }` на каждое изменение состояния — **без троттлинга до 1 с** для `ringing`
  (звонок не ждёт), остальные — общий троттлинг. В каталоге транзитных — `requiredPermission: 'intercom.use'`.
  Клиент перечитывает `GET /intercom/calls/active` (`SSE_INVALIDATION_MAP`).

## Тесты

`intercom-calls.e2e.spec.ts` (фейковый ISAPI-терминал умеет «звонить»: сигнал в потоке + `callStatus` по сценарию
из разведки — добавь в фейк):

- «сигнал вызова → ringing ≤ 1 с, SSE-кадр только операторам с intercom.use»;
- «первый answer — talkId, второй — 409 с именем ответившего»;
- «reject → callSignal reject на терминале»;
- «нет ответа до bellTimeout → missed и запись журнала»;
- «hangup завершает разговор и вызов»;
- «строка терминала о вызове появляется в журнале с категорией «Домофон»»;
- «missed — список за период».

## Ограничения

- Звонок «терминал → монитор» не делается (шаг 182, отложен).
- Состояние вызова — только в памяти.

## После

- `docs/modules/intercom.md` — вызов: схема состояний (`mermaid`), API, вариант по разведке.
- `[x]` в PROGRESS (с вариантом), заметка, коммит.
