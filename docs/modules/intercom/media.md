# Модуль intercom — медиа-путь

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Медиа-путь

```mermaid
flowchart LR
  T["Терминал<br/>rtsp://…:554/Streaming/Channels/101"] -- "RTSP по TCP, digest MD5;<br/>RTP interleaved: 0 — видео, 2 — звук" --> C["RtspConnection<br/>ответы и кадры $"]
  C --> S["RtspSession<br/>OPTIONS → DESCRIBE → SETUP ×2 → PLAY<br/>keep-alive, тишина, TEARDOWN"]
  S -- "RTP H.264" --> D["H264Depacketizer<br/>NAL, STAP-A, FU-A → AccessUnit (Annex B)"]
  S -- "RTP PCMU" --> A["AudioChunk<br/>нагрузка как есть"]
  D --> H["DeviceMediaSession<br/>кэш группы кадров"]
  A --> H
  H -- "MediaViewer ×≤4" --> B["Браузер: GET /api/intercom/:id/media<br/>WebCodecs + AudioWorklet"]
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
([разговор](talk.md#разговор--intercomtalks)).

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
  но сессию держит — разведка 173 (120 с) и проверка живого терминала через сервер (70 с): `405` и `501` — не отказ.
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
- **Пустые пакеты перед IDR** (живой терминал): перед каждым IDR, кроме первого в сессии, терминал шлёт два
  RTP-пакета без нагрузки с `marker` и **своей нумерацией `seq`** (17083, 17084 при основной 33192…). Пустой пакет
  пропускается и в счёт разрывов не идёт (следующим номером основной нумерации — сдвигает её). Посчитанные разрывом, они
  дают «разрыв» перед каждым IDR: видео идёт 2 с после подключения и встаёт, звук идёт.
- Разрыв `seq` — брошены кадр с разрывом и кадр, с которого поток продолжился (у первого мог пропасть хвост, у
  второго — голова); дальше — только со следующего IDR. Выдача и начинается с IDR.
- FU-A без начала, два начала подряд, конец кадра посреди FU-A, битый STAP-A, кадр больше 1 МБ — кадр брошен, ждём IDR.
- IDR без SPS или PPS в своём кадре получает последние увиденные (из SDP или потока) в начало: SPS, PPS, остальное.
  Пока SPS или PPS нет — кадры не отдаются. SPS короче 4 байт параметром не считается.
- Звук — нагрузка RTP как есть: `AudioChunk { timestamp8k, data }` (у терминала по 320 байт, 40 мс).

## Хаб — `IntercomMediaHub`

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
  сервер): разговор этого пользователя через устройство заканчивается. `viewersOf(deviceId)` — для статуса.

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
Метки видео и звука идут от разных часов RTP (RTCP терминал не шлёт): клиент их не сводит — оба идут с
минимальной задержкой, у звука буфер 120 мс.

## Сеть и nginx

Отдельный `location` не нужен. В общем `location /api/` стоят `proxy_read_timeout 300s` (heartbeat раз в 5 с не даёт
ему сработать), `gzip off` и `proxy_max_temp_file_size 0` (ничего не уходит во временный файл на SD), а заголовок
ответа `X-Accel-Buffering: no` выключает буферизацию — кадр уходит браузеру сразу. Без буфера nginx читает у сервера
не быстрее, чем принимает браузер, поэтому затор медленного зрителя доходит до хаба.
