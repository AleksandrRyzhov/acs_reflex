# Модуль intercom — разговор

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Разговор — `IntercomTalks`

```mermaid
sequenceDiagram
  participant B as Браузер оператора
  participant S as Сервер (IntercomTalks)
  participant L as DeviceLane (door)
  participant T as Терминал
  B->>S: POST /intercom/:id/talk
  S->>L: openTalk
  L->>T: PUT TwoWayAudio/channels/1/open
  T-->>S: sessionId
  S->>T: GET deviceInfo без подписи → вызов digest
  S->>T: PUT audioData?sessionId=… Content-Length (предел + 30 с)
  S-->>B: { talkId } · журнал talkStarted · SSE talkChanged
  loop ~10 раз в секунду
    B->>S: POST /intercom/talk/:talkId/audio (X-Seq, ≤ 1600 байт)
    S->>T: байты в тот же PUT
  end
  B->>S: DELETE /intercom/talk/:talkId (или автозавершение)
  S->>T: обрыв PUT audioData
  S->>L: closeTalk(sessionId)
  S-->>B: 204 · журнал talkEnded · SSE talkChanged
```

**Протокол терминала** (разведка 173, Д5, Д12): `open` → `sessionId` (32 символа `[a-z0-9]`); звук — **один долгий
`PUT …/audioData?sessionId=…` с `Content-Length`**, µ-law 8 кГц. `Transfer-Encoding: chunked` терминал не принимает,
поэтому не `fetch` с телом-потоком, а свой сокет (`node:net` / `node:tls`). Длина объявляется с запасом — предел
разговора плюс 30 с (`TALK_DECLARED_SPARE_SECONDS`), соединение рвётся раньше; больше объявленного звук не уходит.
Второй `open` при открытом канале — 400 `invalidOperation`; застрявший сеанс снимает `close` без `sessionId`.

**`TalkAudioSink`** (`talk/talk-audio-sink.ts`):

- Мимо `DeviceLane` (как поток событий): долгое соединение заняло бы очередь — дверь во время разговора открывается
  без ожидания (Д10; тест «дверь открывается во время разговора»).
- Свой `DigestContext`: вызов берётся `GET /ISAPI/System/deviceInfo` без подписи прямо перед `PUT` (nonce живёт ~3 с).
  Только Basic — `authProtocol`, пароль не уходит; 401 с вызовом на свежую подпись — пароль не тот: `IsapiAuthGuard`
  устройства останавливает все каналы (ADR-0012), `DeviceConnections.recordAuthFailure`.
- HTTPS — только к закреплённому сертификату: DER сверяется побайтно до первого байта запроса (имя не проверяется — у
  сертификата терминала нет SAN, В13); не закреплён или чужой — `tls`.
- **Запас 300 мс** (`prebufferMs`): первые 2400 байт копятся и уходят разом — без него терминал теряет ~0,1 с на первой
  секунде (Д5). Дальше — как приходят.
- **Затор** (сокет не принимает) — очередь не больше 1 с (`maxQueuedMs`, 8000 байт), старое выбрасывается.
- Ответ не ждётся (терминал отвечает `200` сразу и дальше читает тело), только проверяется: не `200` или
  `ResponseStatus` с `statusCode` не 1 — `refused`; терминал закрыл соединение — `remote`.

**`IntercomTalks`** (`talk/intercom-talks.ts`) — состояние в памяти `deviceId → разговор`:

- **Один разговор на устройство** (`voicetalkNums = 1`): другой оператор — 409 `intercom.talkBusy` «Через устройство
  «{name}» уже говорит другой оператор: {userName}». Тот же оператор нажал «Говорить» снова (перезагрузил страницу) —
  прежний разговор заканчивается (`operator`), начинается новый. Устройство занято и на время открытия канала.
- **Открытие:** `IntercomDevices.available` (404 / 409 `intercom.deviceUnavailable`) → `openTalk` через `DeviceLane`
  (`door`, клиент — по слоту, как у двери) → `TalkAudioSink.open` → `talkId` (128 случайных бит, hex). Канал занят, а
  своего разговора нет — сеанс, чей `close` не дошёл (перезапуск сервера): `close` без `sessionId` и `open` ещё раз;
  снова занят — 409 `intercom.talkRefused`. Отказ терминала — тем же `device.*`, что у двери (`toDeviceException`).
- **Кусок:** только владелец (`talkId` чужой или завершённого — 404 `intercom.talkNotFound`); больше 1600 байт —
  413 `intercom.talkChunkTooLarge` (`readRawBody` с пределом на маршруте); `X-Seq` не целое `0…2³²−1` — 400
  `common.validation`. `seq` не больше последнего — дубль или опоздавший, игнор; пропуск тишиной не заполняется. Ни
  журнала, ни БД, ни лога на кусок.
- **Автозавершение** (причина — `INTERCOM_TALK_END_REASONS`, словами — `UI_MESSAGES.intercom.talkEndReasons`):

  | Причина | Когда |
  |---|---|
  | `silence` | нет кусков голоса 10 с (`silenceMs`); тишина, которую сервер сам шлёт терминалу, не считается |
  | `timeLimit` | `talkTime` терминала (`device_capabilities.talk_time_seconds`, у F-KD-3323PMC 90 с), не больше 300 с (`maxTalkMs`) |
  | `mediaClosed` | оператор закрыл последнее видео устройства (`onViewerLeft`); разговор без видео не закрывается этим |
  | `mediaLost` | нет RTP от терминала 10 с в SIP-вызове; в журнале вызова — «связь с терминалом потеряна» |
  | `loggedOut` | отзыв сессии, из которой начат разговор (`SessionCacheService.onRevoked`: выход, «закрыть сессию», смена пароля) |
  | `permissions` | `user.permissionsChanged`, `user.deactivated`, `user.deleted` — как у видео, при любой смене прав |
  | `deviceOffline` | `device.connectionChanged` `online: false`; записи `CLOSING_ENTRIES` хаба (выключено, удалено, адрес, пароль…) |
  | `deviceDropped` | терминал оборвал или отверг `PUT audioData` |
  | `operator` / `shutdown` | `DELETE` / остановка сервера |

  Тишина и предел проверяются таймером раз в 500 мс (`tickMs`), он работает, только пока есть разговоры.
- **Конец:** `sink.close` → `closeTalk(sessionId)` через `DeviceLane` (ошибка — в лог, состояние очищается всё равно:
  застрявший канал снимет следующее открытие) → журнал → SSE.
- **Журнал:** `intercom.talkStarted` «Начат разговор через устройство {name}» — после открытия канала;
  `intercom.talkEnded` «Окончен разговор через устройство {name}: {reason}, длительность {duration}» (`talkDuration`:
  «45 с», «1 мин 05 с») — после закрытия. `withDomainEvents`, видно с `devices.view`, на вкладках не всплывает
  (`LIVE_NOTICE_EXCLUDED`), правило сверки — `none`.
- **SSE** `intercom.talkChanged { deviceId }` — транзитный (троттлинг по устройству, право `intercom.use`): окно видео
  перечитывает `GET /intercom/:deviceId/status` — «говорит Петров».
- В лог — только факты с id устройства: начат, конец (причина), соединение звука закончилось (причина), канал занят и
  освобождается, `close` не удался (сообщение `IsapiError` — метод и путь без запроса).
- Сроки — `INTERCOM_TALK_SETTINGS` (`talk/intercom-talk.settings.ts`, тесты ужимают тишину и шаг таймера).
