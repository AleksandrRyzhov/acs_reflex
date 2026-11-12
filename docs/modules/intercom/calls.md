# Модуль intercom — вызов по номеру и кнопка «Центр»

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Вызов по номеру

Посетитель набрал номер на терминале → звонит только адресатам этого номера, которые сейчас в системе. Состояние живёт в памяти (`IntercomCalls`); в базу пишутся только итоги в журнал. [Кнопка «Центр»](#кнопка-центр) — тот же движок, `origin: 'center'`. Канал `TwoWayAudio` SIP-вызов не открывает: звук и видео — [RTP](sip-station.md#медиа-sip-вызова).

```mermaid
stateDiagram-v2
  [*] --> routing: INVITE
  routing --> done: 404 нет номера / 486 занят / 488 нет звука / 503 предел или порты
  routing --> lingering: 180, никого нет в сети
  routing --> ringing: 180, адресаты в сети
  ringing --> answering: первый answer
  answering --> ringing: терминал не принял или связи нет до 200
  answering --> talking: 200 OK
  ringing --> done: пропущенный cancelled или noAnswer
  answering --> done: CANCEL посетителя
  talking --> done: конец разговора
  lingering --> done: CANCEL или страховочный 408
```

`routing` — поиск номера, до `180`. Отмена в этой паузе, если номер всё же наш, — пропущенный `cancelled` без `180`. После `unavailable` и `allDeclined` журнал уже написан, диалог остаётся (`lingering`): терминал занят (второй INVITE — `486`), отказа нет, ждём его CANCEL. Своего BYE до `200` нет.

Почему без отказа (разведка 210, С2): при открытом потоке событий любой отказ терминал показывает как «линия занята», а «нет ответа» — только по своему таймауту. `404` и `486` остаются для того, чего быть не должно. Номера нет и номер не разрешён на этом терминале (`numbersAllowedOn`) — оба `404`, их не различаем. В предложении нет ни PCMU, ни PCMA — `488` сразу, до `180` и до резерва портов. Свой второй INVITE — `486`, даже если общий предел уже выбран. Предел — `memoryProfile.intercomCalls` (2 / 4 / 8), сверх — SIP `503`. Весь диапазон RTP занят — тоже `503`, тоже до `180`. Считаются маршрутизация, звонок, ответ, разговор и ожидание CANCEL.

Первый `answer` забирает вызов синхронно, до любого ожидания. Второй — `409 intercom.callAlreadyAnswered` «На вызов уже ответил {name}» (имя в именительном). Транспорт не принял ответ — снова `ringing` и `409 intercom.deviceUnavailable`. После `200`, если разговор не открылся, — BYE и `callEnded` с причиной обрыва связи, в `ringing` не возвращаемся. `decline` — только «у меня». Отклонили все, кто сейчас в сети (есть SSE, учётка активна, не скрыт), — `missed(allDeclined)`, терминалу отказа нет. Пустой список «в сети» этим не считается.

CANCEL из `ringing` или `answering`: раньше 55 с — `cancelled` («посетитель положил трубку»), ближе к минуте терминала — `noAnswer`. Страховка `ringing` и `answering` — 130 с (`ringTimeoutMs`): `missed(noAnswer)` и `reject(408)`. Таймер снимается вместе с вызовом. BYE в разговоре — `ended(visitor)`, свой BYE не шлём. `hangUp` ответившего — BYE и `ended(operator)`. Автозавершение [разговора](talk.md#разговор--intercomtalks) (тишина, `talkTime`, закрыт поток, отзыв сессии, права, связь) — свой BYE и та же причина в журнале.

Остановка сервера: звонок и ожидание CANCEL — `480` без строки пропущенного; разговор — BYE и `callEnded` («остановка сервера»). Пока процесс остановлен, новый INVITE — `480`, не `486`.

### Кто что может

Видеть вызов, ответить, отклонить, положить трубку и смотреть видео этого вызова — адресаты снимка на момент звонка, пока их не скрыли и (для списка «мои») они не отклонили. `intercom.use` не нужно. Деактивация или удаление учётки во время звонка прячет вызов; если она как раз отвечала и `200` ещё не ушёл — снова `ringing`. Админ с `intercom.manage` чужие живые вызовы не видит.

Дверь — `POST /intercom/calls/:callId/door`, только пока `talking`. Ответивший, если у номера `canOpenDoor`, или любой с `devices.control`. Команда — `DeviceControlService.door` (очередь устройства, приоритет `door`). Чужой (не адресат и без `devices.control`) — `404 intercom.callNotFound`. Ответивший без флага и без `devices.control` — `403 intercom.doorNotAllowed`. В журнале две строки: обычная `device.doorControlled` и `intercom.callDoorOpened` «Дверь открыта из разговора: номер {number}, {who}».

Чужой `callId` и не адресат на ответ, отклонение, трубку и видео — `404`, не `403`.

### API

Контроллер `intercom/calls`, чтобы не пересечься с `intercom/:deviceId`. Все маршруты `@SessionOnly`; адресата проверяет сервис. `callId` — 32 hex.

| Метод и путь | Кто | Ответ |
|---|---|---|
| `GET /api/intercom/calls/mine` | сессия | `IncomingCallView[]`: `callId`, устройство `{id, name, placement}`, номер `{number, name, canOpenDoor}`, `state` `ringing` \| `answering` \| `talking`, `ringingSeconds`, `answeredBy` `{id, name}` \| `null`, `recipientCount` — сколько адресатов ещё видят вызов (подсказка «Отклонить только у меня»). Живые фазы, без отклонивших и скрытых |
| `GET /api/intercom/calls/my-numbers` | сессия | `UserIntercomNumber[]` — номера, где пользователь адресат: меню показывает звук вызова и уведомления только им. Свои — без `users.view` |
| `POST /api/intercom/calls/:callId/answer` | адресат | 201 `{ talkId }` |
| `POST /api/intercom/calls/:callId/decline` | адресат | 204 |
| `POST /api/intercom/calls/:callId/hangup` | ответивший | 204 |
| `POST /api/intercom/calls/:callId/door` | ответивший с `canOpenDoor` или `devices.control` | 204 |
| `GET /api/intercom/calls/:callId/media` | адресат, пока вызов звонит; после ответа — только ответивший | [поток видео](media.md#кадрирование-потока) с этого терминала. Строку `intercom.videoOpened` не пишет (решение 2026-11-08): у вызова свои строки ответа, конца и двери. До ответа — превью по RTSP, без звука (`hearsAudio`). После `200` — RTP SIP, звук у ответившего. Сервер сам закрывает поток, когда этот адресат больше не может смотреть: вызов кончился или пропущен (в том числе ожидание CANCEL и остановка), он отклонил, ответил другой, учётку отключили или удалили. Отказ — JSON до заголовков |

### Журнал и вкладки

`withDomainEvents`, группа «Домофония», в журнале видно с `intercom.manage`. Действующий у ответа, конца и двери — оператор; у пропущенного — нет. Объект — устройство. Строки терминала `5/0x33` у SIP-вызова нет (это [«Центр»](#кнопка-центр)).

| Тип | Текст |
|---|---|
| `intercom.callAnswered` | Отвечен вызов с устройства {device}: номер {number} «{name}», ответил {who}, звонило {waited} |
| `intercom.callEnded` | Завершён вызов с устройства {device}: номер {number} «{name}», длительность {duration}, {who} |
| `intercom.callMissed` | Пропущенный вызов с устройства {device}: номер {number} «{name}». {reason}. Адресаты: {recipients} |
| `intercom.callDoorOpened` | Дверь открыта из разговора: номер {number}, {who} |
| `intercom.callForMe` | транзитный, в журнал не пишется. Кадр `{ ids: { callId } }` |

Причины пропущенного (`UI_MESSAGES.intercom.callMissReasons`): `noAnswer` «никто не ответил», `unavailable` «никого нет в сети», `allDeclined` «все отклонили», `cancelled` «посетитель положил трубку». Имена адресатов — в тексте; пустой список — «—». Id адресатов (`recipientIds`) и id пропущенного (`missedCallId`) — в параметрах записи для подписчиков `audit.committed`; в строку журнала идут текст и `entity_type = 'intercomMissedCall'`.

`intercom.callForMe` уходит только соединениям адресатов снимка, которых не скрыли (`SseHub.sendTransientToUsers`, без фильтра по праву). Отклонивший тоже получает кадр, чтобы вкладка обновилась; в `GET /mine` его вызова уже нет. Начало звонка не троттлится. Дальше — `TransientEventsPublisher`, ключ `intercom.callForMe:<callId>`. В каталоге у типа право `intercom.manage`, чтобы ошибочная общая рассылка не показала чужой вызов. Клиент по этому кадру и по четырём строкам журнала перечитывает `['intercom', 'calls']` — карточки звонка `IncomingCallDock`; ключ срочный — перечитывается и в свёрнутой вкладке.

**Для рассылок** движок шлёт доменное `intercom.callStateChanged`: `ringing` — когда вызов пошёл адресатам в сети, с промисом снимка (никого нет в сети — только `missed`); `answered` — с именем ответившего; `missed` — после записи журнала и строки, с `missedCallId` и `hasSnapshot`; `ended`. Отдельного `rejected` нет: станция не отказывает, «все отклонили» — это `missed`. Подписчик — [`IntercomNotifications`](../notifications/rules.md#вызовы-домофона).

Файлы: `calls/intercom-calls.ts`, `calls/intercom-calls.controller.ts`, `calls/intercom-call.settings.ts` (`ringTimeoutMs` 130 с, `admitDelayMs` 0 — пауза только в тестах), типы — `shared/src/intercom/calls.ts`.

## Кнопка «Центр»

Посетитель нажал «Центр» → звонит адресатам номера «Центра», как вызов по номеру: тот же `IntercomCalls`, те же фазы, журнал `intercom.call*`, SSE, ответ, дверь, видео `GET /intercom/calls/:callId/media`, предел `memoryProfile.intercomCalls` общий. Отличие — транспорт: «Центр» приходит не по SIP, а частью потока `subscribeEvent`, и при включённой станции тоже (разведка 210, С4).

```mermaid
sequenceDiagram
  participant T as Терминал
  participant S as DeviceEventStreams
  participant C as CenterCallTransport
  participant E as IntercomCalls
  T->>S: voiceTalkEvent request (без serialNo) + строка 5/0x33
  S->>C: onCenterCall(device, request, currentEvent)
  C->>E: ringCenter(device)
  E-->>E: номер «Центра» → адресаты, SSE
  E->>T: answer: PUT callSignal answer, затем TwoWayAudio/open
  E->>T: hangUp: TwoWayAudio/close, PUT callSignal hangUp
  T->>S: voiceTalkEvent cancel (~64 с без ответа или посетитель ушёл)
  S->>C: onCenterCall(device, cancel, …)
  C->>E: cancelCenter(device)
```

**Признаки у терминала** (разведка 173, Д2–Д3): `eventType: "voiceTalkEvent"`, `VoiceTalkEvent.cmdType` `request` или `cancel`, `target.unitType: "center"`, без `serialNo`. Это не событие журнала: курсор `AcsEvent` не двигается, в `events` не пишется. Строка журнала терминала `5/0x33` «Вызов центра» приходит отдельно, обычным событием, категория «Домофон» (`acs.intercom`). `callStatus` и `callerInfo` не используются: всегда `idle`. Без открытого потока у терминала «ошибка вызова».

**Номер «Центра».** Строка `intercom_device_settings` у терминала, если есть (`null` в ней — «Центр не назначен», общая настройка не подставляется), иначе `intercom_settings`. Область номера (`numbersAllowedOn`) не проверяется: номер выбран для «Центра» явно. Номера нет или адресатов нет в сети — пропущенный `unavailable` сразу и ожидание `cancel` терминала (`lingering`).

**Без отказа.** «Центру» терминалу ничего не шлётся, кроме `answer` и `hangUp`: на `callSignal reject` терминал говорит «линия занята» (ADR-0042, п. 4). Никого нет в сети, все отклонили, страховка движка 130 с, остановка сервера — молча; терминал сам через ~64 с скажет «нет ответа» и пришлёт `cancel`.

**Ответ.** `callSignal answer` (очередь устройства, приоритет `door`), затем [разговор](talk.md#разговор--intercomtalks) — `IntercomTalks.start` с `TwoWayAudio`. Порядок — как в разведке 173. Терминал не принял `answer` (ошибка, не 200) — снова `ringing` и `409 intercom.deviceUnavailable`. После `answer`, если разговор не открылся (например, канал звука занят), — `callSignal hangUp` и `callEnded`. Видео — RTSP хаба, источник не меняется.

**Отбой.** Трубка ответившего, автозавершение разговора (тишина, `talkTime`, выход), `cancel` терминала во время разговора — `callSignal hangUp` в очереди; ошибка — в лог (терминал сам кончит разговор по `talkTime`).

**Повтор и досланное.** `request` того же терминала при живом вызове «Центра» — тот же вызов; при разговоре или чужом (SIP) вызове — предупреждение в лог и игнор. Досланная при переподключении потока часть (`currentEvent: false`) звонок не начинает: посетитель давно мог уйти. Досланный `cancel` закрывает висящий вызов. Поле `currentEvent` у досланного `voiceTalkEvent` на живом терминале не видено — приёмка 181.

**Перезапуск сервера** во время вызова «Центра» теряет его (состояние в памяти): терминал сбросит вызов сам.
