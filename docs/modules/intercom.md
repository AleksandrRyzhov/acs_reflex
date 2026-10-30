# Модуль intercom — домофония

`packages/server/src/modules/intercom/` · План — [stage6-intercom.md](../plan/stage6-intercom.md) · Решения —
[ADR-0033](../adr/0033-intercom-operator-media.md) (видео и звук), [ADR-0042](../adr/0042-intercom-numbers-sip-station.md)
(номера, SIP-станция) · Поведение терминала — [разведка, «Домофония»](../iflow/recon/F-KD-3323PMC-V4.48.40/README.md#домофония-шаг-173)

## Что сделано

- Шаг 174 — медиа-путь от терминала до сервера: клиент RTSP и разбор RTP в кадры H.264 и звук G.711µ.
- Шаг 175 — видео и звук терминала в браузер: `IntercomModule`, право `intercom.use`, хаб (одна сессия RTSP на
  устройство, раздача зрителям), поток `GET /api/intercom/:deviceId/media` со своим кадрированием. Экрана ещё нет
  (шаг 177), голоса оператора — тоже (шаг 176).

## API

| Метод и путь | Право | Ответ |
|---|---|---|
| `GET /api/intercom/:deviceId/media` | `intercom.use` | Поток `application/vnd.reflex.media` ([кадрирование](#кадрирование-потока)); `Cache-Control: no-store`, `X-Accel-Buffering: no` |

До заголовков потока (отказ — обычный JSON с кодом):

| Проверка | Ошибка |
|---|---|
| Устройства нет | 404 `common.notFound` |
| Не включено, не принято или не на связи | 409 `intercom.deviceUnavailable` — «Видео устройства «{name}» недоступно. Состояние: {state}»; `{state}` — словами из `UI_MESSAGES.devices.states` (как в колонке «Связь»), непринятое — `UI_MESSAGES.intercom.stateNotAdopted` |
| Зрителей устройства уже 4 или всего 8 | 429 `intercom.tooManyViewers` (`{max}` — какой предел) |

Открытие потока пишет в журнал `intercom.videoOpened` «Открыто видео устройства {name}» (оператор — в колонке
действующего, видно с `devices.view`, группа «Домофония»): одна запись на открытие, конец просмотра не пишется — видео
ничего не меняет, а запись на каждое закрытие окна — износ SD. Уведомлением на вкладках не всплывает
(`LIVE_NOTICE_EXCLUDED`, как выгрузка отчёта).

## Право

`intercom.use` «Видео и разговор с терминалом» (группа «Домофония», включает `devices.view`, ADR-0033, п. 8). Дверь
из разговора — по-прежнему `devices.control` (шаг 177); ответить на вызов — адресат номера без права (ADR-0042).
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
| `rtp.ts` | `parseRtp` — версия, padding, extension, CSRC, marker, PT, seq, метка, ssrc |
| `h264-depacketizer.ts` | `H264Depacketizer` — RTP → `AccessUnit { timestamp90k, keyframe, data }` |
| `avc-codec-string.ts` | `avcCodecString(sps)` → `avc1.PPCCLL` для `VideoDecoder.configure`; `avcCodecStringOfFrame(annexB)` — по SPS внутри кадра |
| `intercom-media-hub.ts` | `IntercomMediaHub` — реестр сессий по устройствам, лимит зрителей (резерв места до записи в журнал), heartbeat, закрытие по событиям |
| `device-media-session.ts` | `DeviceMediaSession` — одна сессия RTSP устройства, кэш группы кадров, переподключение, задержка закрытия |
| `media-viewer.ts` | `MediaViewer` — что уходит одному зрителю: `init` и ключевой кадр, затор, звук на время затора |
| `intercom-media.settings.ts` | Сроки хаба (`INTERCOM_MEDIA_SETTINGS`, тесты ужимают), `MAX_VIEWERS_PER_DEVICE` = 4, `MAX_VIEWERS` = 8 |

Рядом с `media/`: `intercom.controller.ts` (маршрут), `intercom-media.service.ts` (`IntercomMediaService.admit` —
проверка устройства, резерв места, запись в журнал), `intercom.module.ts`.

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
  в 30 с.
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
Метки видео и звука идут от разных часов RTP (RTCP терминал не шлёт): согласовать звук с картинкой должен клиент
(шаг 177).

## Сеть и nginx

Отдельный `location` не нужен. В общем `location /api/` стоят `proxy_read_timeout 300s` (heartbeat раз в 5 с не даёт
ему сработать), `gzip off` и `proxy_max_temp_file_size 0` (ничего не уходит во временный файл на SD), а заголовок
ответа `X-Accel-Buffering: no` выключает буферизацию — кадр уходит браузеру сразу. Без буфера nginx читает у сервера
не быстрее, чем принимает браузер, поэтому затор медленного зрителя доходит до хаба.

## Ограничения

- Ничего не пишется ни на диск, ни в лог, ни в БД: ни кадры, ни звук, ни сессии и зрители (только память).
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
- Сценарии: `dropPacket(seq)` (у видео seq с 1000), `stall()` (ни кадров, ни ответов), `closeAfter(ms)`,
  `sendGarbage()`; неверный пароль — клиент просто приходит с чужим.
- Счётчики: `requests` (`method`, `uri`, `authorized`), `count(method)`, `connections` (принято всего),
  `openConnections`.

## Тесты

`media/*.spec.ts` — разбор (RTP, SDP с образцом разведки, H.264, строка кодека, поток RTSP);
`rtsp-session.e2e.spec.ts` — сеанс на фейке со сжатыми сроками (`FAST`); `media-viewer.spec.ts` — затор, звук, ключевой
кадр, `end`; `intercom-media.e2e.spec.ts` — поток через HTTP на трёх фейковых терминалах (обычный, с P-кадрами по 12 КБ,
с чужим паролем RTSP). `startFakeIsapiDevice({ rtsp })` отдаёт в `adminAccesses` порт фейкового RTSP; сроки хаба
ужаты (`FAST`), боевые проверяются по константам. Кадрирование — `shared/src/intercom/media-frame.spec.ts`.
