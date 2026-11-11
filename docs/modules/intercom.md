# Модуль intercom — домофония

`packages/server/src/modules/intercom/` · План — [stage6-intercom.md](../plan/stage6-intercom.md) · Решения —
[ADR-0033](../adr/0033-intercom-operator-media.md) (видео и звук), [ADR-0042](../adr/0042-intercom-numbers-sip-station.md)
(номера, SIP-станция) · Поведение терминала — [разведка, «Домофония»](../iflow/recon/F-KD-3323PMC-V4.48.40/README.md#домофония-шаг-173)

## Что сделано

- Шаг 174 — медиа-путь от терминала до сервера: клиент RTSP и разбор RTP в кадры H.264 и звук G.711µ.
- Шаг 175 — видео и звук терминала в браузер: `IntercomModule`, право `intercom.use`, хаб (одна сессия RTSP на
  устройство, раздача зрителям), поток `GET /api/intercom/:deviceId/media` со своим кадрированием.
- Шаг 176 — голос оператора на терминал: [разговор](#разговор--intercomtalks-шаг-176) (`IntercomTalks`,
  `TalkAudioSink`), операции драйвера `openTalk`/`closeTalk`, статус устройства.
- Шаг 177 — окно разговора в браузере ([client.md, «Окно разговора»](client.md#окно-разговора-шаг-177)); по итогам
  проверки с живым терминалом — keep-alive с ответом 405 и пустые пакеты перед IDR (ниже); фейк RTSP проигрывает
  тестовую таблицу.
- Шаг 211 — справочник номеров и кнопка «Центр» ([ниже](#справочник-номеров-шаг-211)). Заливка на терминалы — шаг 214.
- Шаг 213 — SIP-станция: UDP, транзакции RFC 3261, регистратор ([ниже](#sip-станция-шаг-213)). Учётку на терминал заливает шаг 214.
- Шаг 215 — вызов по номеру: маршрут, адресаты, ответ, дверь ([ниже](#вызов-по-номеру-шаг-215)).
- Шаг 178 — кнопка «Центр»: тот же движок, вход — `voiceTalkEvent` потока событий, ответ и отбой — `callSignal` ([ниже](#кнопка-центр-шаг-178)).
- Шаг 216 — медиа SIP-вызова: звук и видео по RTP в тот же поток и тот же `POST` голоса ([ниже](#медиа-sip-вызова-шаг-216)).
- Шаг 179 — звонок у адресатов в браузере ([client.md, «Звонок у адресата»](client.md#звонок-у-адресата-шаг-179)); сервер — `GET /calls/my-numbers`, `recipientCount` в `IncomingCallView`, `userId` говорящего в статусе.

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/intercom/:deviceId/media` | `intercom.use` | — | Поток `application/vnd.reflex.media` ([кадрирование](#кадрирование-потока)); `Cache-Control: no-store`, `X-Accel-Buffering: no` |
| `GET /api/intercom/:deviceId/status` | `intercom.use` | — | `IntercomStatus` `{ talking: { userId, userName, startedAt } \| null; viewers; online }`. `userId` (шаг 179) — окно не пишет «Сейчас говорит» про свой же разговор из другой вкладки || null; viewers; online }` |
| `POST /api/intercom/:deviceId/talk` | `intercom.use` | — | 201 `{ talkId }` (32 hex) — канал звука терминала открыт |
| `POST /api/intercom/talk/:talkId/audio` | сессия; владелец разговора в сервисе | сырое тело µ-law ≤ 1600 байт, заголовок `X-Seq` | 204 |
| `DELETE /api/intercom/talk/:talkId` | `intercom.use` | — | 204 |

Типы и пределы — `shared/src/intercom/talk.ts` (`INTERCOM_TALK_CHUNK_MAX_BYTES`, `INTERCOM_TALK_SEQ_HEADER`,
`intercomTalkIdSchema`, `IntercomStatus`, `INTERCOM_TALK_END_REASONS`).

До заголовков потока (отказ — обычный JSON с кодом):

| Проверка | Ошибка |
|---|---|
| Устройства нет | 404 `common.notFound` |
| Не включено, не принято или не на связи | 409 `intercom.deviceUnavailable` — «Видео и разговор через устройство «{name}» недоступны. Состояние: {state}» (общий для видео и разговора, шаг 177); `{state}` — словами из `UI_MESSAGES.devices.states` (как в колонке «Связь»), непринятое — `UI_MESSAGES.intercom.stateNotAdopted` |
| Зрителей устройства уже 4 или всего 8 | 429 `intercom.tooManyViewers` (`{max}` — какой предел) |

Открытие потока пишет в журнал `intercom.videoOpened` «Открыто видео устройства {name}» (оператор — в колонке
действующего, видно с `devices.view`, группа «Домофония»): одна запись на открытие, конец просмотра не пишется — видео
ничего не меняет, а запись на каждое закрытие окна — износ SD. Уведомлением на вкладках не всплывает
(`LIVE_NOTICE_EXCLUDED`, как выгрузка отчёта).

## Право

`intercom.use` «Видео и разговор с терминалом» (группа «Домофония», включает `devices.view`, ADR-0033, п. 8). Вызов по номеру
видят и берут адресаты снимка без `intercom.use`; дверь из этого разговора — ответивший при `canOpenDoor` или любой
с `devices.control` ([вызов](#вызов-по-номеру-шаг-215), ADR-0042, п. 4). Голос в этот разговор идёт тем же
`POST /intercom/talk/:talkId/audio`, но маршрут сессионный: адресат без `intercom.use` иначе не смог бы говорить.
Чужой `talkId` отсекает сервис (`404`). Открытие и закрытие обычного разговора шага 176 по-прежнему требуют
`intercom.use`. Дверь обычного разговора шага 177 открывает только `devices.control`.
Права проверяет `AccessGuard` при подключении; `user.permissionsChanged`, `user.deactivated`, `user.deleted` закрывают
потоки пользователя (`end(forbidden)`), переподключение снова проходит через guard — приём потока мониторинга
(ADR-0028, п. 3).

## Медиа-путь

```mermaid
flowchart LR
  T["Терминал<br/>rtsp://…:554/Streaming/Channels/101"] -- "RTSP по TCP, digest MD5;<br/>RTP interleaved: 0 — видео, 2 — звук" --> C["RtspConnection<br/>ответы и кадры $"]
  C --> S["RtspSession<br/>OPTIONS → DESCRIBE → SETUP ×2 → PLAY<br/>keep-alive, тишина, TEARDOWN"]
  S -- "RTP H.264" --> D["H264Depacketizer<br/>NAL, STAP-A, FU-A → AccessUnit (Annex B)"]
  S -- "RTP PCMU" --> A["AudioChunk<br/>нагрузка как есть"]
  D --> H["DeviceMediaSession<br/>кэш группы кадров"]
  A --> H
  H -- "MediaViewer ×≤4" --> B["Браузер: GET /api/intercom/:id/media<br/>WebCodecs + AudioWorklet (шаг 177)"]
```

Ничего не перекодируется: сервер только перекладывает байты (ADR-0033, п. 2). Медиа идёт мимо `DeviceLane` (п. 5).

## Файлы — `media/`

| Файл | Что делает |
|---|---|
| `rtsp-connection.ts` | `RtspConnection` — TCP (`Bun.connect`), запросы с `CSeq`, ответы по `CSeq`; `RtspStreamParser` — ответы RTSP и кадры `$<канал><длина><данные>` вперемешку, куски дособираются; `RtspError` (виды), `RtspCloseReason`, `withDeadline` |
| `rtsp-session.ts` | `RtspSession.open(endpoint, handlers, timeouts)` — весь сеанс, digest, keep-alive, сторож тишины, `close()`; `rtspEndpointOf(device, cipher)` — логин и пароль ISAPI, расшифровка `DeviceSecretCipher`; `RtspAuthError` |
| `sdp.ts` | `parseSdp` — треки, payload type, кодек, частота, `a=control`, `fmtp`; `spropParameterSets`; `resolveControlUrl` |
| `rtp.ts` | `parseRtp` — версия, padding, extension, CSRC, marker, PT, seq, метка, ssrc; `encodeRtp` — пакет без CSRC (голос на терминал) |
| `g711.ts` | `linearToUlaw`, `pcmaToPcmu`, `pcmuToPcma` — таблица, без отдельного кодека в браузере |
| `intercom-media-source.ts` | `IntercomMediaSource` — RTSP-сессия или SIP-вызов кладут кадры в одну сессию хаба |
| `h264-depacketizer.ts` | `H264Depacketizer` — RTP → `AccessUnit { timestamp90k, keyframe, data }` |
| `avc-codec-string.ts` | `avcCodecString(sps)` → `avc1.PPCCLL` для `VideoDecoder.configure`; `avcCodecStringOfFrame(annexB)` — по SPS внутри кадра |
| `intercom-media-hub.ts` | `IntercomMediaHub` — реестр сессий по устройствам, лимит зрителей (резерв места до записи в журнал), heartbeat, закрытие по событиям |
| `device-media-session.ts` | `DeviceMediaSession` — одна сессия RTSP устройства, кэш группы кадров, переподключение, задержка закрытия |
| `media-viewer.ts` | `MediaViewer` — что уходит одному зрителю: `init` и ключевой кадр, затор, звук на время затора |
| `intercom-media.settings.ts` | Сроки хаба (`INTERCOM_MEDIA_SETTINGS`, тесты ужимают), `MAX_VIEWERS_PER_DEVICE` = 4, `MAX_VIEWERS` = 8 |

Рядом с `media/`: `intercom.controller.ts` (маршруты), `intercom-media.service.ts` (`IntercomMediaService.admit` —
резерв места, запись в журнал), `intercom-devices.ts` (`IntercomDevices.available` — устройство есть, включено,
принято, на связи; общая проверка видео и разговора), `intercom.module.ts`. Разговор — `talk/`
([ниже](#разговор--intercomtalks-шаг-176)).

## Сеанс RTSP

- URL — `rtsp://<host>:<порт>/Streaming/Channels/101` (IPv6 — в скобках); порт — `device_capabilities.rtsp_port`
  (`Security/adminAccesses`, строка `RTSP`; у тестового терминала 554), не прочитан — 554.
- `OPTIONS` терминал отдаёт без пароля; `DESCRIBE` — сначала 401 с вызовом digest (MD5 **без `qop`**), повтор с
  подписью. **Второй 401 подряд на один запрос — `RtspAuthError`, без повторов**: после 3–5 отказов терминал блокирует
  IP. 401 без Digest (только Basic) — тоже `RtspAuthError`, пароль не уходит.
- `SETUP` видео — `Transport: RTP/AVP/TCP;unicast;interleaved=0-1`, звука — `2-3`; если терминал назначил свои
  каналы в ответе — слушаются они. Нет `Session` в ответе — `RtspError('protocol')`.
- Трек видео — первый `H264`, звука — первый `PCMU` в SDP (payload type — из SDP); нет H.264 — `RtspError('unsupported')`;
  нет PCMU — сессия без звука.
- `PLAY` — с `Range: npt=0.000-`; `PLAY`, keep-alive и `TEARDOWN` — на URL совокупного управления (`a=control:*` →
  базовый URL; `Content-Base`, если терминал его прислал).
- Keep-alive — `GET_PARAMETER` раз в `min(timeout/2, 30)` с; `timeout` у `Session` терминал не шлёт → 60 с по RFC → раз
  в 30 с. **Терминал отвечает на него `405`** (метода нет в `Public`: `OPTIONS, DESCRIBE, SETUP, TEARDOWN, PLAY, PAUSE`),
  но сессию держит — разведка 173 (120 с) и шаг 177 (70 с живого терминала через сервер): `405` и `501` — не отказ.
  Другой не 2xx — `protocol`.
- Сроки (`RTSP_TIMEOUTS`): соединение 5 с, ответ 5 с, тишина в потоке 5 с, `TEARDOWN` 1 с.
- `handlers.described({ audioClockRate })` (необязательный) — треки известны, `PLAY` ещё не ушёл: первый кадр приходит
  раньше, чем `open` вернёт сессию, а хабу частота звука нужна уже для `init`.
- `handlers.closed(reason)` — ровно один раз после успешного `open`: `local` (наш `close()`), `remote` (терминал закрыл
  соединение), `stalled` (тишина 5 с или keep-alive без ответа), `protocol` (мусор в потоке, ответ больше 64 КБ,
  keep-alive отвергнут). Неудачный `open` бросает и `closed` не зовёт; соединение закрыто, после `SETUP` — с `TEARDOWN`.
- В лог: `debug` — метод и статус каждого запроса с id устройства (в production `debug` выключен), `log` — начало и
  конец сеанса с причиной. Пароль, `Authorization`, адрес, тела, кадры и звук — никогда (тест «пароль, подпись digest и
  адрес не попадают в лог»).

## Разбор H.264

- Терминалу в SDP верить нельзя: заявлены `packetization-mode=0` и `profile-level-id=4D0014`, а поток — FU-A с SPS
  `avc1.420032`; `sprop-parameter-sets` нет. **Кодек — только из SPS потока** (`RtspSession.videoCodec`, `null` до
  первого SPS); SPS и PPS терминал шлёт перед каждым IDR (раз в 2 с), первый IDR — через 20–70 мс после `PLAY`.
- Граница кадра — бит `marker` или смена метки времени.
- **Пустые пакеты перед IDR** (живой терминал, шаг 177): перед каждым IDR, кроме первого в сессии, терминал шлёт два
  RTP-пакета без нагрузки с `marker` и **своей нумерацией `seq`** (17083, 17084 при основной 33192…). Пустой пакет
  пропускается и в счёт разрывов не идёт (следующим номером основной нумерации — сдвигает её). До шага 177 они давали
  «разрыв» перед каждым IDR: видео шло 2 с после подключения и вставало, звук шёл.
- Разрыв `seq` — брошены кадр с разрывом и кадр, с которого поток продолжился (у первого мог пропасть хвост, у
  второго — голова); дальше — только со следующего IDR. Выдача и начинается с IDR.
- FU-A без начала, два начала подряд, конец кадра посреди FU-A, битый STAP-A, кадр больше 1 МБ — кадр брошен, ждём IDR.
- IDR без SPS или PPS в своём кадре получает последние увиденные (из SDP или потока) в начало: SPS, PPS, остальное.
  Пока SPS или PPS нет — кадры не отдаются. SPS короче 4 байт параметром не считается.
- Звук — нагрузка RTP как есть: `AudioChunk { timestamp8k, data }` (у терминала по 320 байт, 40 мс).

## Хаб — `IntercomMediaHub` (шаг 175)

- **Одна сессия RTSP на устройство** (канал 101): открывается с первым зрителем, закрывается с `TEARDOWN` через 10 с
  после ухода последнего (`lingerMs`). Зритель вернулся раньше — та же сессия, картинка сразу из кэша. Терминал держит
  6 сессий (разведка 173, Д7) — хаб берёт одну, сколько бы ни было зрителей.
- **Лимиты** — 4 зрителя на устройство, 8 всего (ADR-0033, п. 6). Место резервируется до записи в журнал
  (`reserve` → `attach` или `release`): параллельные запросы не обгоняют лимит.
- **Кэш группы кадров** — последний IDR и кадры после него, до 3 с или 1 МБ (вышли за предел — кэш выброшен до
  следующего IDR). Новый зритель работающей сессии сразу получает `init` и весь кэш. Терминал даёт IDR раз в 2 с, а
  новая сессия — сразу (разведка 173): кэш нужен второму и следующим зрителям.
- **`init`** строится по SPS ключевого кадра (`avcCodecStringOfFrame`), частота звука — из SDP (`described`). Новый
  `init` (другой кодек, переподключение) уходит зрителю перед ближайшим ключевым кадром.
- **Кадр собирается один раз** (`encodeMediaFrame`) и пишется каждому зрителю тем же буфером: процессор Pi только
  перекладывает байты.
- **Медленный зритель** (`MediaViewer`): `res.write` вернул `false` — до `drain` видео выбрасывается, после — ждём
  ключевой кадр; звук копится не больше 0,5 с и уходит по `drain`; затор дольше 5 с — зритель закрыт (`end(slow)`,
  соединение рвётся: кадр `end` он всё равно не прочтёт). Остальные зрители ничего не замечают. Ключевой кадр больше
  буфера ответа (16 КБ) даёт `false` и сразу `drain` — тогда ничего не выброшено и ключевой кадр не нужен. Замер на
  Bun 1.4.2: обычному зрителю `drain` приходит за миллисекунды, а не читающий даёт `false` после ~200–400 КБ в буферах
  сокета, и `drain` от него не приходит.
- **Обрыв RTSP** (`remote`, `stalled`, `protocol`, неудачный `open`) — зрителям `reconnecting`, попытки через 1, 2, 5 с;
  кончились — `end(unavailable)`. Счёт попыток сбрасывает пришедший ключевой кадр. `RtspAuthError` — сразу
  `end(authFailed)` без повторов: после 3–5 отказов терминал блокирует адрес.
- **Закрытие сессии** (`end(deviceChanged)`) — запись журнала устройства из `CLOSING_ENTRIES` (`audit.committed`):
  `device.disabled`, `.deleted`, `.connectionChanged` (адрес, порт, логин, пароль), `.networkChanged`, `.authFailed`,
  `.identityMismatch`, `.certificateMismatch`. Открытие двери и настройки видео не трогают (Д3: дверь открывают во
  время разговора). Остановка сервера — `end(shutdown)` всем и `TEARDOWN`.
- Адрес RTSP читается из БД на каждое подключение (`findRuntimeDevice`): выключено, удалено или не настроено —
  `end(deviceChanged)`.
- Heartbeat — раз в 5 с всем зрителям не в заторе; заодно закрываются медленные, когда кадров нет.
- В лог — только факты с id устройства: зритель открыт (сколько на устройстве), закрыт (причина), сессия остановлена
  (причина), неудачный `open` (сообщение `RtspError` — метод и статус, без адреса и пароля).
- `onViewerLeft(deviceId, userId)` — у пользователя не осталось потоков видео устройства (закрыл сам или закрыл
  сервер): разговор этого пользователя через устройство заканчивается (шаг 176). `viewersOf(deviceId)` — для статуса.

## Разговор — `IntercomTalks` (шаг 176)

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

## Кадрирование потока

`shared/src/intercom/media-frame.ts` — один код для сервера и клиента: `encodeMediaFrame`, `encodeMediaJsonFrame`,
`MediaFrameReader` (разбор по кускам `fetch`), `MEDIA_FRAME_TYPES`, `MEDIA_END_REASONS`.

| Тип (1 байт) | Метка (4 байта) | Длина (4 байта) | Данные |
|---|---|---|---|
| `1` init | 0 | n | JSON `{ codec: 'avc1.…', audio: 'pcmu' \| null, sampleRate: 8000 }` |
| `2` видео, ключевой | ts90k | n | Annex B (SPS и PPS — в начале) |
| `3` видео | ts90k | n | Annex B |
| `4` звук | ts8k | n | µ-law как есть (у терминала 320 байт, 40 мс) |
| `5` heartbeat | 0 | 0 | — (раз в 5 с) |
| `6` reconnecting | 0 | 0 | — |
| `7` end | 0 | n | JSON `{ reason }`: `authFailed`, `unavailable`, `slow`, `deviceChanged`, `forbidden`, `shutdown` |

Числа — big-endian без знака. Кадр длиннее 2 МБ или неизвестный тип — поток испорчен (`MediaFrameReader` бросает).
Метки видео и звука идут от разных часов RTP (RTCP терминал не шлёт): клиент (шаг 177) их не сводит — оба идут с
минимальной задержкой, у звука буфер 120 мс.

## Сеть и nginx

Отдельный `location` не нужен. В общем `location /api/` стоят `proxy_read_timeout 300s` (heartbeat раз в 5 с не даёт
ему сработать), `gzip off` и `proxy_max_temp_file_size 0` (ничего не уходит во временный файл на SD), а заголовок
ответа `X-Accel-Buffering: no` выключает буферизацию — кадр уходит браузеру сразу. Без буфера nginx читает у сервера
не быстрее, чем принимает браузер, поэтому затор медленного зрителя доходит до хаба.

## Ограничения

- Ничего не пишется ни на диск, ни в лог, ни в БД: ни кадры, ни звук, ни сессии, зрители и разговоры (только
  память). В журнал — только начало и конец разговора.
- Сервер звук не обрабатывает: эхоподавление — в браузере (шаг 177, `getUserMedia` с `echoCancellation`).
- Микрофон браузер даёт только в защищённом контексте и только если его не запретил `Permissions-Policy`:
  `deploy/nginx/nginx.conf` — `microphone=(self)` (шаг 177).
- Медиа идёт мимо `DeviceLane` (ADR-0033, п. 5): долгое соединение заняло бы очередь, и дверь ждала бы конца просмотра.
- Без `ffmpeg` и библиотек: RTSP, RTP, SDP, H.264 — свой код на встроенном в Bun.
- Буфер разбора ограничен: ответ RTSP — не больше 64 КБ с телом, кадр `$` — не больше 64 КБ самим форматом; мусор в
  потоке рвёт соединение (`protocol`).
- Терминал держит **6** сессий RTSP, седьмую рвёт без ответа (разведка 173, Д7): «одна сессия на устройство» — дело
  хаба (шаг 175).

## Фейковый RTSP-сервер — `testing/fake-rtsp-server.ts`

`startFakeRtspServer({ username, password, sessionTimeoutSeconds?, gopLength? })` — `Bun.listen` на `127.0.0.1:0`,
останавливать в `afterAll`/`afterEach` (`stop()`).

- Как терминал: `OPTIONS` без пароля, остальное — digest MD5 без `qop` (подпись проверяется своим node:crypto, не
  digest.ts); SDP без `sprop-parameter-sets` и с теми же неправдивыми `fmtp`; `timeout` у `Session` — только опцией.
- После `PLAY` — 25 к/с: перед каждым IDR SPS и PPS одиночными NAL, IDR (3000 байт) разбит на FU-A, P-кадры — одиночные
  NAL; звук PCMU 160 байт 50 раз в секунду. IDR — раз в `gopLength` кадров (50, как `GovLength` терминала), первый кадр
  сессии — IDR. SPS — Main 3.1, 1280×720 (`FAKE_RTSP_SPS`, `FAKE_RTSP_CODEC = 'avc1.4d001f'`): в образце разведки SPS
  в SDP нет, собран по ISO 14496-10; содержимое кадров — случайные байты без нулей.
- `pFrameBytes` — размер P-кадра (по умолчанию 600 байт): крупные забивают буферы не читающего зрителя за секунду.
- Как терминал (шаг 177): на `GET_PARAMETER` — `405` (`getParameterStatus` — другой ответ); перед каждым IDR, кроме
  первого, — два пустых пакета со своей нумерацией `seq` (с 17000).
- `video` — вместо синтетики настоящий H.264 Annex B по кругу (`loadTestPattern()` — `testing/assets/test-pattern.h264`,
  640×360, 4 с, без B-кадров; `annexBAccessUnits` режет его на кадры, длинные NAL — FU-A): окно разговора на
  dev-сервере (`bun run dev:devices`) показывает картинку.
- Сценарии: `dropPacket(seq)` (у видео seq с 1000), `stall()` (ни кадров, ни ответов), `closeAfter(ms)`,
  `sendGarbage()`; неверный пароль — клиент просто приходит с чужим.
- Счётчики: `requests` (`method`, `uri`, `authorized`), `count(method)`, `connections` (принято всего),
  `openConnections`.

## Справочник номеров (шаг 211)

«5 — Начальник производства»: номер 1–4 цифры без ведущего нуля (терминал хранит `05` как `5`, `0` не принимает —
шаг 210), название, адресаты — учётные записи (1–16, слот в БД), флаг «можно открыть дверь», «откуда можно набрать» —
все терминалы или выбранные терминалы и зоны. Быть адресатом права не требует. Деактивированная учётная запись
остаётся в номере (`isActive: false`); удалённая уходит каскадом, и номер может остаться без адресатов.

Кнопка «Центр» — тоже номер: одна строка `intercom_settings` и необязательная замена у терминала
(`intercom_device_settings`; строки нет — общая настройка). Удаление номера обнуляет ссылки (`SetNull`), строка
терминала остаётся. На сам терминал номер «Центра» не пишется — это маршрут сервера, сверку не будит.

«Можно набрать с терминала» — одна функция `numbersAllowedOn` (`numbers/number-scope.sql.ts`): `all_terminals`, или
терминал в списке, или его зона (`devices.territory_id`). Терминал без размещения попадает только в первые два случая.
Сколько терминалов получат номер — тот же критерий, только устройства вида `faceTerminal`.

Изменение номера будит сверку **всех** устройств (`SYNC_RULES`, как у групп доступа): старое «откуда» ∪ новое может
задеть терминал, который номер только что покинул, а сигнал сверки не несёт список устройств. Смена размещения двери
уже будит сверку этого устройства — заливка 214 пересчитает номера по зоне.

### Таблицы

| Таблица | Смысл | Ограничения |
|---|---|---|
| `intercom_numbers` | номер, название, флаг двери, `all_terminals` | unique `number`; CHECK `^[1-9][0-9]{0,3}$`; CHECK `length(trim(name))` 1–64 |
| `intercom_number_recipients` | адресат, `slot` 1–16 | PK (`number_id`, `slot`); unique (`number_id`, `user_id`); FK Cascade с обеих сторон |
| `intercom_number_devices` | «можно набрать с» этого терминала | PK; FK Cascade |
| `intercom_number_territories` | «с терминалов этой зоны» | PK; FK номера Cascade, зоны Restrict |
| `intercom_settings` | общая кнопка «Центр», одна строка | CHECK `id = 1`; FK номера SetNull |
| `intercom_device_settings` | замена «Центра» у терминала | PK `device_id` Cascade; номер SetNull |

### API

Схемы — `shared/src/intercom/numbers.ts`. Право справочника — `intercom.manage` (группа «Домофония», включает
`users.view` и `devices.view`).

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /api/intercom/numbers` | `intercom.manage` | `IntercomNumberView[]` |
| `GET /api/intercom/numbers/options` | `intercom.use` | `IntercomNumberOption[]` (`id`, `number`, `name`) — фильтр правила рассылки, шаг 180 |
| `POST /api/intercom/numbers` | `intercom.manage` | `IntercomNumberView` |
| `PUT /api/intercom/numbers/:id` | `intercom.manage` | `IntercomNumberView` |
| `DELETE /api/intercom/numbers/:id` | `intercom.manage` | 204; сколько привязок «Центра» сброшено — в аудите (`affectedCount` и текст) |
| `GET /api/intercom/settings` | `intercom.manage` | `{ centerNumberId, deviceOverrides }` |
| `PUT /api/intercom/settings` | `intercom.manage` | то же; тело `{ centerNumberId }` |
| `PUT /api/intercom/devices/:deviceId/center` | `intercom.manage` | 204; `{ centerNumberId, inherit }` — `inherit` удаляет строку |
| `GET /api/users/:id/intercom-numbers` | `users.view` | `UserIntercomNumber[]` — номера, где учётка адресат, без списков терминалов |

Ошибки: `intercom.numberTaken` (409, `{ number, name, numberId }`), `intercom.numberNotFound`,
`intercom.recipientNotFound` (`{ userId }`), `intercom.deviceNotTerminal` (`{ deviceId }`). Занятый номер — `P2002`
вокруг `withDomainEvents`. Аудит: `intercom.numberCreated` / `numberUpdated` (что изменилось) / `numberDeleted` /
`centerChanged`, группа «Домофония», право `intercom.manage`.

## Тесты

`media/*.spec.ts` — разбор (RTP, SDP с образцом разведки, H.264, строка кодека, поток RTSP);
`rtsp-session.e2e.spec.ts` — сеанс на фейке со сжатыми сроками (`FAST`); `media-viewer.spec.ts` — затор, звук, ключевой
кадр, `end`; `intercom-media.e2e.spec.ts` — поток через HTTP на трёх фейковых терминалах (обычный, с P-кадрами по 12 КБ,
с чужим паролем RTSP). `startFakeIsapiDevice({ rtsp })` отдаёт в `adminAccesses` порт фейкового RTSP; сроки хаба
ужаты (`FAST`), боевые проверяются по константам. Кадрирование — `shared/src/intercom/media-frame.spec.ts`.

Разговор (шаг 176): `talk/talk-audio-sink.spec.ts` — заголовки и подпись, предел длины, затор, отказы в ответе,
неверный пароль, только Basic, тайм-аут, HTTPS с чужим и незакреплённым сертификатом (сырые серверы `node:net` и
фейк); `intercom-talk.e2e.spec.ts` — через HTTP на фейковых терминалах (обычный с RTSP, с `talkTime` 1 с, HTTPS):
порядок кусков, запас 300 мс, занятость, 404/413/400, каждая причина автозавершения, дверь во время разговора,
застрявший канал, повторный старт.

Фейковый ISAPI-терминал (шаг 176): `PUT TwoWayAudio/channels/1/open` (`sessionId`; занят — 400 `invalidOperation`),
`…/close` (без `sessionId` — освобождает любой; с чужим — `invalidOperation`, ответ терминала на чужой не снимался),
`PUT …/audioData` — подпись по заголовкам, тело читается потоком мимо общего разбора и копится (`talkAudio`; в
`journal` тело пустое), ответ — в конце тела (Bun закрывает соединение, отдав ответ раньше). `talkTimeSeconds` —
`talkTime` в `VideoIntercom/operationTime`; `holdTalkChannel()` — застрявший сеанс, `cutTalkAudio()` — обрыв приёма,
`talkCalls`, `talkSession`, `talkAudioConnections`.

SIP-станция (шаг 213): `sip/sip-message.spec.ts`, `sip-digest.spec.ts`, `sip-transactions.spec.ts` — разбор,
digest и таймеры на ручных часах; `sip-station.e2e.spec.ts` — настоящий UDP и фейк `testing/fake-sip-terminal.ts`.

Вызов (шаг 215): `intercom-calls.e2e.spec.ts` — фейковый SIP-терминал, фейковый ISAPI и SSE-клиенты тестов. Медиа RTP нет.

«Центр» (шаг 178): `intercom-center-call.e2e.spec.ts` — поток событий фейкового ISAPI открыт (`streamHeartbeatMs`). Фейк: `ring({ current })` — часть `voiceTalkEvent` `request` и строка `5/0x33` (у досланной — без строки), `cancelCall({ current })`, `PUT VideoIntercom/callSignal` — 200 и запись в `callSignals`, `GET callStatus` — всегда `idle`. Разбор части — `devices/events/event-stream.spec.ts` на образцах разведки.

## SIP-станция (шаг 213)

Своя станция принятых включённых терминалов (ADR-0042). UDP, без сторонней библиотеки: `node:dgram` и `node:crypto`. HTTP API у станции нет. Слушает `INTERCOM_SIP_PORT` (по умолчанию 5060; `0` — свободный порт, так в тестах) на `INTERCOM_SIP_BIND` (по умолчанию `0.0.0.0`). Ошибка привязки сокета не роняет сервер: в диагностике «SIP: станция не слушает». Ответ `Server: reflex`, realm digest — `reflex`.

```mermaid
sequenceDiagram
  participant T as Терминал
  participant S as SIP-станция
  T->>S: REGISTER без Authorization
  S-->>T: 401 WWW-Authenticate
  T->>S: REGISTER Digest
  S-->>T: 200 Contact, Expires
  T->>S: INVITE (SDP)
  S-->>T: 100 Trying
  S-->>T: 180 Ringing
  S-->>T: 200 OK (SDP)
  T->>S: ACK
```

Регистрация живёт только в памяти (`deviceId` → контакт и срок) и не пишется в базу. Срок — запрошенный, не больше 3600 с; заголовка `Expires` нет — 3600 с. `Expires: 0` снимает привязку и всё равно отвечает 200. Пароль учётки — в `intercom_sip_accounts`, AES-256-GCM, контекст HKDF `intercom-sip` (не тот, что у пароля терминала). Digest: MD5, `qop=auth`. Nonce на 5 минут и только для адреса, которому выдан. Второй REGISTER с неверным ответом — 403, не новый 401.

INVITE принимается без живой регистрации. Разведка 210 (С8): после перезапуска сервера терминал сразу зовёт, `registerStatus` у него остаётся истинным, заголовка `Authorization` нет. Станция узнаёт терминал по адресу принятого включённого устройства и пользователю `From`. Чужой `From` с разрешённого адреса — 403. Digest на INVITE не спрашивается.

Защита: ответ только адресам принятых включённых устройств, остальные датаграммы молча (счётчик `dropped` в диагностике, без строки лога на каждую). Жетонное ведро 50 сообщений/с с адреса, запас 50. Датаграмма больше 4096 байт и неразобранное отбрасываются. В лог — метод или код, устройство и причина отказа. Тело, SDP, `Authorization` и пароль не логируются.

Транзакции: на INVITE сразу 100; повтор INVITE повторяет последний ответ; конечный ответ повторяется (500 мс, удвоение до 4 с), пока нет ACK. Нет ACK на `200` за 32 с — свой BYE и `ended('timeout')` (RFC 3261 §13.3.1.4). До `200` свой `hangUp` — `480`, не BYE: диалога ещё нет, `487` оставлен CANCEL. После `200` повтор ответа останавливается перед BYE. Транзакция забывается через 32 с после финального ответа. CANCEL — 200 на CANCEL и 487 на INVITE, если конечного ответа ещё не было. BYE терминала — 200. Свой BYE после ответа — клиентская не-INVITE транзакция (таймеры E и F, 32 с). OPTIONS — 200 с `Allow`. INFO, UPDATE, PRACK, REFER, SUBSCRIBE, NOTIFY, MESSAGE, PUBLISH — 405. Прочее — 501.

Диагностика устройства (`GET /devices/:id/diagnostics`): `sip.registeredUntil`, `sip.line` («SIP: зарегистрирован до ЧЧ:ММ», «нет регистрации» или «SIP: станция не слушает»), `sip.dropped` — один счётчик на всю станцию. Состояние читает `SipDiagnostics` через DI, без общей переменной модуля.

Файрвол платы: `allow_device_firewall` в `deploy/lib/common.sh` открывает UDP порта станции и диапазон RTP вызова из `DEVICE_ALLOWED_NETWORKS` (сборка образа, ввод, обновление). На плате не проверялось — приёмка, шаг 181.

Отдельного выключателя домофонии нет: станция слушает всегда (порт по умолчанию 5060).

## Залив на терминал (шаг 214)

Принятый терминал с домофонией сам получает учётку и справочник. Контроллеру это не пишется.

Адрес станции для терминала — интерфейс, с которого сервер видит хост терминала: UDP `connect` на порт 5060 без отправки датаграммы, берётся `address().address`. `0.0.0.0` и `::` адресом не считаются. За NAT и при нескольких интерфейсах — `INTERCOM_SIP_ADVERTISED_HOST`. Порт в SIP/1 — тот, что занял сокет (`boundPort`), а не `0` из тестового `INTERCOM_SIP_PORT`. Считается на каждой сверке настроек; смена перезаливает SIP/1.

Учётка (`intercom_sip_accounts`) создаётся при первой заливке, до записи на терминал: логин `rx` и 6 цифр, пароль 16 символов, шифрование до insert. `PUT /ISAPI/System/Network/SIP/1`: `enabled`, `registrar` и `proxy` — этот адрес, порты — порт станции, `userName` и `authID` — логин, `expires` 60 (минуты, образец и С8). `displayName` — имя устройства, если оно из латиницы, цифр и пробела (до 32); иначе `reflex`. Пароль терминал в GET не отдаёт: сверяем остальные поля и пишем пароль снова, только когда они разошлись. Перед PUT станция перечитывает учётку, иначе REGISTER получает 403.

`callPriority` держим как в образце разведки 210 (С5): `platform`+`indoor` приоритет 0, `VoIP` 1, пустая группа 2, таймаут 60. VoIP первым не ставим. 404 SIP/1 или `callPriority` — прошивка без объекта, не ошибка настроек.

Справочник — `IntercomPhonebookSync`, приоритет очереди `apply`, не `door`, вне транзакции БД. Желаемое: `numbersAllowedOn` → `{ roomNo: номер, phoneNumbers: [номер] }`. Адресатов на терминал нет: смена адресата хеш не меняет и терминал не будит. Номера мониторов (шаг 182) встанут в тот же список, когда появится таблица. Хеш — `intercom_device_phonebook`, одна строка на устройство, пишется только после успешной заливки. Сигнал (`intercom.number*`, перенос двери, принятие) при том же хеше терминал не читает. Глубокая сверка (подключение и раз в сутки) читает `phoneSearch` страницами по 30, один `searchID` на проход: нет записи — `POST`, другие телефоны — `PUT /PhoneNumberRecords/<id>`, чужие и лишние — `DELETE`. Одна запись — один запрос, без пауз (С9). Повтор без изменений базу и терминал не пишет. Отказ — классы a–e как у людей: backoff, пауза устройства, «Справочник номеров не залит» в диагностике. Людей сверка не снимает. 404 поиска — прошивка без книги, без ошибки.

Диагностика устройства: прежняя строка SIP и «Номеров на терминале: N (совпадает)». Страница устройства показывает обе. Health `intercom.sipNotRegistered` — принятый терминал домофона на связи без регистрации дольше 2×`expires` (120 минут); часы с первого наблюдения, без имён и id. Пароль SIP не логируется и в API не отдаётся.

## Вызов по номеру (шаг 215)

Посетитель набрал номер на терминале → звонит только адресатам этого номера, которые сейчас в системе. Состояние живёт в памяти (`IntercomCalls`); в базу пишутся только итоги в журнал. [Кнопка «Центр»](#кнопка-центр-шаг-178) — тот же движок, `origin: 'center'`. Канал `TwoWayAudio` SIP-вызов не открывает: звук и видео — [RTP](#медиа-sip-вызова-шаг-216).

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

CANCEL из `ringing` или `answering`: раньше 55 с — `cancelled` («посетитель положил трубку»), ближе к минуте терминала — `noAnswer`. Страховка `ringing` и `answering` — 130 с (`ringTimeoutMs`): `missed(noAnswer)` и `reject(408)`. Таймер снимается вместе с вызовом. BYE в разговоре — `ended(visitor)`, свой BYE не шлём. `hangUp` ответившего — BYE и `ended(operator)`. Конец разговора шага 176 (тишина, `talkTime`, закрыт поток, отзыв сессии, права, связь) — свой BYE и та же причина в журнале.

Остановка сервера: звонок и ожидание CANCEL — `480` без строки пропущенного; разговор — BYE и `callEnded` («остановка сервера»). Пока процесс остановлен, новый INVITE — `480`, не `486`.

### Кто что может

Видеть вызов, ответить, отклонить, положить трубку и смотреть видео этого вызова — адресаты снимка на момент звонка, пока их не скрыли и (для списка «мои») они не отклонили. `intercom.use` не нужно. Деактивация или удаление учётки во время звонка прячет вызов; если она как раз отвечала и `200` ещё не ушёл — снова `ringing`. Админ с `intercom.manage` чужие живые вызовы не видит.

Дверь — `POST /intercom/calls/:callId/door`, только пока `talking`. Ответивший, если у номера `canOpenDoor`, или любой с `devices.control`. Команда — `DeviceControlService.door` (очередь устройства, приоритет `door`). Чужой (не адресат и без `devices.control`) — `404 intercom.callNotFound`. Ответивший без флага и без `devices.control` — `403 intercom.doorNotAllowed`. В журнале две строки: обычная `device.doorControlled` и `intercom.callDoorOpened` «Дверь открыта из разговора: номер {number}, {who}».

Чужой `callId` и не адресат на ответ, отклонение, трубку и видео — `404`, не `403`.

### API

Контроллер `intercom/calls`, чтобы не пересечься с `intercom/:deviceId`. Все маршруты `@SessionOnly`; адресата проверяет сервис. `callId` — 32 hex.

| Метод и путь | Кто | Ответ |
|---|---|---|
| `GET /api/intercom/calls/mine` | сессия | `IncomingCallView[]`: `callId`, устройство `{id, name, placement}`, номер `{number, name, canOpenDoor}`, `state` `ringing` \| `answering` \| `talking`, `ringingSeconds`, `answeredBy` `{id, name}` \| `null`, `recipientCount` — сколько адресатов ещё видят вызов (шаг 179: подсказка «Отклонить только у меня»). Живые фазы, без отклонивших и скрытых |
| `GET /api/intercom/calls/my-numbers` | сессия | `UserIntercomNumber[]` — номера, где пользователь адресат (шаг 179): меню показывает звук вызова и уведомления только им. Свои — без `users.view` |
| `POST /api/intercom/calls/:callId/answer` | адресат | 201 `{ talkId }` |
| `POST /api/intercom/calls/:callId/decline` | адресат | 204 |
| `POST /api/intercom/calls/:callId/hangup` | ответивший | 204 |
| `POST /api/intercom/calls/:callId/door` | ответивший с `canOpenDoor` или `devices.control` | 204 |
| `GET /api/intercom/calls/:callId/media` | адресат, пока вызов звонит; после ответа — только ответивший | поток шага 175 с этого терминала. Строку `intercom.videoOpened` не пишет (решение 2026-11-08): у вызова свои строки ответа, конца и двери. До ответа — превью по RTSP, без звука (`hearsAudio`). После `200` — RTP SIP, звук у ответившего. Сервер сам закрывает поток, когда этот адресат больше не может смотреть: вызов кончился или пропущен (в том числе ожидание CANCEL и остановка), он отклонил, ответил другой, учётку отключили или удалили. Отказ — JSON до заголовков |

### Журнал и вкладки

`withDomainEvents`, группа «Домофония», в журнале видно с `intercom.manage`. Действующий у ответа, конца и двери — оператор; у пропущенного — нет. Объект — устройство. Строки терминала `5/0x33` у SIP-вызова нет (это [«Центр»](#кнопка-центр-шаг-178)).

| Тип | Текст |
|---|---|
| `intercom.callAnswered` | Отвечен вызов с устройства {device}: номер {number} «{name}», ответил {who}, звонило {waited} |
| `intercom.callEnded` | Завершён вызов с устройства {device}: номер {number} «{name}», длительность {duration}, {who} |
| `intercom.callMissed` | Пропущенный вызов с устройства {device}: номер {number} «{name}». {reason}. Адресаты: {recipients} |
| `intercom.callDoorOpened` | Дверь открыта из разговора: номер {number}, {who} |
| `intercom.callForMe` | транзитный, в журнал не пишется. Кадр `{ ids: { callId } }` |

Причины пропущенного (`UI_MESSAGES.intercom.callMissReasons`): `noAnswer` «никто не ответил», `unavailable` «никого нет в сети», `allDeclined` «все отклонили», `cancelled` «посетитель положил трубку». Имена адресатов — в тексте; пустой список — «—». Id адресатов (`recipientIds`) и id пропущенного (`missedCallId`) — в параметрах записи для подписчиков `audit.committed`; в строку журнала идут текст и `entity_type = 'intercomMissedCall'` (шаг 217).

`intercom.callForMe` уходит только соединениям адресатов снимка, которых не скрыли (`SseHub.sendTransientToUsers`, без фильтра по праву). Отклонивший тоже получает кадр, чтобы вкладка обновилась; в `GET /mine` его вызова уже нет. Начало звонка не троттлится. Дальше — `TransientEventsPublisher`, ключ `intercom.callForMe:<callId>`. В каталоге у типа право `intercom.manage`, чтобы ошибочная общая рассылка не показала чужой вызов. Клиент по этому кадру и по четырём строкам журнала перечитывает `['intercom', 'calls']` — карточки звонка `IncomingCallDock` (шаг 179); ключ срочный — перечитывается и в свёрнутой вкладке.

**Для рассылок (шаг 180)** движок шлёт доменное `intercom.callStateChanged`: `ringing` — когда вызов пошёл адресатам в сети, с промисом снимка (никого нет в сети — только `missed`); `answered` — с именем ответившего; `missed` — после записи журнала и строки, с `missedCallId` и `hasSnapshot`; `ended`. Отдельного `rejected` нет: станция не отказывает, «все отклонили» — это `missed`. Подписчик — [`IntercomNotifications`](notifications.md#вызовы-домофона-шаг-180).

Файлы: `calls/intercom-calls.ts`, `calls/intercom-calls.controller.ts`, `calls/intercom-call.settings.ts` (`ringTimeoutMs` 130 с, `admitDelayMs` 0 — пауза только в тестах), типы — `shared/src/intercom/calls.ts`.

## Пропущенные вызовы со снимком (шаг 217)

ADR-0042, п. 6: переадресации нет — пропущенный остаётся событием у адресатов. Файлы — `missed/`.

**Снимок.** Когда вызов начинает звонить (`ringing`, и SIP, и «Центр»), `IntercomCallSnapshots.take` просит
`GET /ISAPI/Streaming/channels/101/picture` через `DeviceLane` с приоритетом `door` (драйвер — `IsapiDriver.picture`;
ответ не JPEG → `badResponse`). Срок — `takeTimeoutMs` 3 с вместе с очередью (сигнал задачи и подстраховочная гонка).
Не успел, терминал не на связи или снимки выключены — `null`, пропущенный без фото. Канал — `MAIN_STREAM_CHANNEL` хаба
видео: `device_capabilities.video_channel` из `Streaming/channels` (первый включённый H.264; у F-KD-3323PMC 101),
не сообщил — 101. На живом терминале кадр — 75–144 мс, ~38 КБ, видео под снимком не проседает. Кадр живёт в `CallEntry.snapshot` (только память): ответ
обнуляет его — о разговорах на диск ничего не пишется (ADR-0033, п. 7).

**Пропущен.** `writeMiss` ждёт снимок (не дольше срока), пишет файл `IntercomSnapshotStore.save` до транзакции, затем
одной `withDomainEvents` — `intercom.callMissed` и строку `intercom_missed_calls` с адресатами (активные адресаты
номера минус отключённые за время звонка). Время строки — начало вызова, `ring_seconds` — от `180` (или начала) до итога.
Пропавшие за звонок устройство, номер или учётка не роняют запись: ссылка не пишется, снимки имён остаются.

**Хранилище** (`IntercomSnapshotStore`, по образцу `ReportOriginalStore`): `INTERCOM_SNAPSHOTS_DIR/ГГГГ/ММ/ДД/<id>.jpg`
(день UTC), каталоги 700, файлы 600, запись через `.tmp` + `rename`. Свободно меньше 1 ГБ (проверка не чаще раза в
минуту, одна строка лога на смену состояния) — не пишет. Уборка папками дней раз в час и сразу после смены срока;
срок — `storage_settings` (90 дней, 7…1095, шаг 232, [storage](storage.md)), читается при каждой операции. Строка при уборке не меняется. В бэкап не входит (`production.md`). Модуль
`IntercomSnapshotsModule` (хранилище и репозиторий) — общий для домофонии и журнала.

| Метод и путь | Кто | Ответ |
|---|---|---|
| `GET /api/intercom/calls/missed?since=&all=` | сессия; `all=1` — только `intercom.manage`, иначе 403 `permission.denied` | `MissedCallView[]`, новые сверху, не старше 7 дней (`since` раньше — обрезается), не больше 200: `id`, `occurredAt`, `device {id \| null, name}`, `number {id \| null, number, name}`, `origin`, `reason`, `ringSeconds`, `hasSnapshot` (снят и в сроке хранения). Без `all` — только где пользователь адресат |
| `GET /api/intercom/calls/missed/:id/snapshot` | адресат этого пропущенного или `intercom.manage` | `image/jpeg`, `Cache-Control: private, max-age=3600`. Чужой, несуществующий, без снимка, удалённый по сроку — одна 404 `intercom.snapshotNotFound` |

**Журнал.** Запись `intercom.callMissed` (видна с `intercom.manage`) получает `photoUrl` — адрес снимка, пока он снят и в
сроке: одна выборка `intercom_missed_calls` на страницу, без проверки файла. Ячейка «Кадр» и окно журнала показывают его,
как кадр прохода.

**Главная.** `components/home/MissedCallsCard.tsx` — мои пропущенные за сутки (ключ `['intercom', 'calls', 'missed']`);
пусто — блока нет. Строка: миниатюра (щелчок — крупно), «14:32 · «Вход в цех» → 5 Начальник производства», причина для
адресата (`UI_MESSAGES.intercom.missed.reasons`: `unavailable` — «вы были не в сети»), «звонил N с», «Видео» — окно
терминала шага 177, только с `intercom.use` и если устройство ещё есть. Новый пропущенный будит ключ адресным
`intercom.callForMe` (шаг 215): он уходит адресатам после записи, отдельного кадра нет.

`dev:devices` отдаёт на `picture` `testing/assets/caller-snapshot.jpg` — на dev-сервере у пропущенного видна миниатюра.

## Медиа SIP-вызова (шаг 216)

После ответа посетитель и адресат слышат друг друга, адресат видит посетителя. Тот же поток, что видео по RTSP, и тот же `POST` голоса. Сервер не декодирует: перекладывает RTP. Сокеты и таймеры — вне транзакции БД. Тела пакетов и SDP в лог не пишутся.

```mermaid
flowchart LR
  T["Терминал"] -- "RTP PCMU или PCMA, 20 мс" --> A["UDP звука"]
  T -- "RTP H.264" --> V["UDP видео"]
  A --> M["SipCallMedia"]
  V --> M
  M -- "кадры в ту же сессию" --> H["DeviceMediaSession"]
  H --> B["браузер: поток вызова"]
  B -- "POST audio, µ-law" --> S["SipRtpTalkSink"]
  S -- "RTP 160 байт" --> T
```

До ответа `GET /intercom/calls/:callId/media` — превью по RTSP, без звука. Видео терминала до `200` по SIP не идёт (разведка 210). После `200` хаб подменяет источник (`useSource` / `adoptExternal`): RTSP этой сессии закрывается, кадры пишет SIP — и поток вызова, и обычный зритель `GET /intercom/:deviceId/media`. Второй путь в браузер не заводится. Конец вызова закрывает только потоки `GET /intercom/calls/:callId/media`. Если обычный зритель ещё смотрит, сессия шлёт `reconnecting` и снова открывает RTSP (счётчик попыток с нуля). Зрителей не осталось — сессия закрывается. Пока идёт разговор, уход последнего зрителя сессию не останавливает: таймер простоя снят, сессию закроет конец вызова. `clearSource` снимает источник, только если вызов его активировал и в хабе лежит именно он.

Звук в `init` всегда `pcmu`. PCMA терминала переводится в µ-law таблицей (`g711.ts`): браузер шага 177 другой кодек не играет. На терминал уходит тот же PT, что в ответе (0 или 8).

**Порты.** `INTERCOM_RTP_PORTS`, по умолчанию `40000-40099`; `0` — эфемерные (тесты). На вызов два UDP-сокета, даже если в предложении нет видео: неиспользуемый держится до конца и закрывается вместе с вызовом. Весь диапазон занят — SIP `503` до `180`. Принимается RTP только с адреса терминала; первый пакет версии 2 фиксирует порт источника (симметричный RTP). Сначала шлём на порт `m=` предложения и адрес SIP-пира. Четыре нулевых байта — не RTP, порт не фиксируют.

**SDP ответа** (`sip/sdp-answer.ts`), по разведке 210, вариант `a`: звук PCMU `sendrecv` (нет PCMU — PCMA; нет обоих — `488`); видео H.264 `recvonly` с PT предложения; прочие `m=` — порт 0. Порядок и число `m=` как в предложении. `telephone-event` в ответ не входит и на провод не уходит (С7: DTMF «#» открывает дверь). `fmtp` видео — только `packetization-mode=1`.

**Голос оператора.** `SipRtpTalkSink`: пакеты по 20 мс (160 байт), `seq`, `timestamp`, свой `SSRC`, `marker` на первом. Запас в начале — `prebufferMs` (300 мс): пока он не набран, на провод уходит тишина, голос не тратится. Дальше, пока оператор молчит, — тишина µ-law `0xFF`. Автозавершение «тишина 10 с» считает только куски `POST`, не эти пакеты.

**Видео.** RTP H.264 → `H264Depacketizer` → кадры в хаб. Ключевой кадр — по SPS/PPS. Потеря пакетов — как в шаге 174: кадр бросается, ждём следующий IDR. Нагрузка видео копируется один раз перед разборщиком (сокет переиспользует буфер); в поток зрителей кадр кодируется один раз.

Нет RTP 10 с после ответа — `endTalk(..., 'mediaLost')`, свой BYE, в журнале вызова «связь с терминалом потеряна».

Файлы: `sip/sdp-answer.ts`, `sip/sip-call-media.ts`, `sip/sip-rtp-talk-sink.ts`, `sip/rtp-ports.ts`, `media/g711.ts`, `media/intercom-media-source.ts`.

## Кнопка «Центр» (шаг 178)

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
  E->>T: answer: PUT callSignal answer, затем TwoWayAudio/open (шаг 176)
  E->>T: hangUp: TwoWayAudio/close, PUT callSignal hangUp
  T->>S: voiceTalkEvent cancel (~64 с без ответа или посетитель ушёл)
  S->>C: onCenterCall(device, cancel, …)
  C->>E: cancelCenter(device)
```

**Признаки у терминала** (разведка 173, Д2–Д3): `eventType: "voiceTalkEvent"`, `VoiceTalkEvent.cmdType` `request` или `cancel`, `target.unitType: "center"`, без `serialNo`. Это не событие журнала: курсор `AcsEvent` не двигается, в `events` не пишется. Строка журнала терминала `5/0x33` «Вызов центра» приходит отдельно, обычным событием, категория «Домофон» (`acs.intercom`). `callStatus` и `callerInfo` не используются: всегда `idle`. Без открытого потока у терминала «ошибка вызова».

**Номер «Центра».** Строка `intercom_device_settings` у терминала, если есть (`null` в ней — «Центр не назначен», общая настройка не подставляется), иначе `intercom_settings` (шаг 211). Область номера (`numbersAllowedOn`) не проверяется: номер выбран для «Центра» явно. Номера нет или адресатов нет в сети — пропущенный `unavailable` сразу и ожидание `cancel` терминала (`lingering`).

**Без отказа.** «Центру» терминалу ничего не шлётся, кроме `answer` и `hangUp`: на `callSignal reject` терминал говорит «линия занята» (ADR-0042, п. 4). Никого нет в сети, все отклонили, страховка движка 130 с, остановка сервера — молча; терминал сам через ~64 с скажет «нет ответа» и пришлёт `cancel`.

**Ответ.** `callSignal answer` (очередь устройства, приоритет `door`), затем разговор шага 176 — `IntercomTalks.start` с `TwoWayAudio`. Порядок — как в разведке 173. Терминал не принял `answer` (ошибка, не 200) — снова `ringing` и `409 intercom.deviceUnavailable`. После `answer`, если разговор не открылся (например, канал звука занят), — `callSignal hangUp` и `callEnded`. Видео — RTSP хаба 175, источник не меняется.

**Отбой.** Трубка ответившего, конец разговора шага 176 (тишина, `talkTime`, выход), `cancel` терминала во время разговора — `callSignal hangUp` в очереди; ошибка — в лог (терминал сам кончит разговор по `talkTime`).

**Повтор и досланное.** `request` того же терминала при живом вызове «Центра» — тот же вызов; при разговоре или чужом (SIP) вызове — предупреждение в лог и игнор. Досланная при переподключении потока часть (`currentEvent: false`) звонок не начинает: посетитель давно мог уйти. Досланный `cancel` закрывает висящий вызов. Поле `currentEvent` у досланного `voiceTalkEvent` на живом терминале не видено — приёмка 181.

**Перезапуск сервера** во время вызова «Центра» теряет его (состояние в памяти): терминал сбросит вызов сам.
