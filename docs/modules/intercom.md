# Модуль intercom — домофония

`packages/server/src/modules/intercom/` · План — [stage6-intercom.md](../plan/stage6-intercom.md) · Решения —
[ADR-0033](../adr/0033-intercom-operator-media.md) (видео и звук), [ADR-0042](../adr/0042-intercom-numbers-sip-station.md)
(номера, SIP-станция) · Поведение терминала — [разведка, «Домофония»](../iflow/recon/F-KD-3323PMC-V4.48.40/README.md#домофония-шаг-173)

## Что сделано

Шаг 174 — медиа-путь от терминала до сервера: клиент RTSP и разбор RTP в кадры H.264 и звук G.711µ. API, прав, таблиц и
Nest-модуля ещё нет — их добавляют шаги 175 (хаб и поток в браузер), 176 (голос оператора) и дальше.

## Медиа-путь

```mermaid
flowchart LR
  T["Терминал<br/>rtsp://…:554/Streaming/Channels/101"] -- "RTSP по TCP, digest MD5;<br/>RTP interleaved: 0 — видео, 2 — звук" --> C["RtspConnection<br/>ответы и кадры $"]
  C --> S["RtspSession<br/>OPTIONS → DESCRIBE → SETUP ×2 → PLAY<br/>keep-alive, тишина, TEARDOWN"]
  S -- "RTP H.264" --> D["H264Depacketizer<br/>NAL, STAP-A, FU-A → AccessUnit (Annex B)"]
  S -- "RTP PCMU" --> A["AudioChunk<br/>нагрузка как есть"]
  D --> H["хаб, шаг 175"]
  A --> H
  H -. "потоковый GET, шаг 175" .-> B["Браузер<br/>WebCodecs + AudioWorklet (шаг 177)"]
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
| `avc-codec-string.ts` | `avcCodecString(sps)` → `avc1.PPCCLL` для `VideoDecoder.configure` |

## Сеанс RTSP

- URL — `rtsp://<host>:<порт>/Streaming/Channels/101` (IPv6 — в скобках); порт по умолчанию 554, свой порт терминала —
  из возможностей (шаг 175).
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

## Ограничения

- Ничего не пишется ни на диск, ни в лог: ни кадры, ни звук.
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
- Сценарии: `dropPacket(seq)` (у видео seq с 1000), `stall()` (ни кадров, ни ответов), `closeAfter(ms)`,
  `sendGarbage()`; неверный пароль — клиент просто приходит с чужим.
- Счётчики: `requests` (`method`, `uri`, `authorized`), `count(method)`, `connections` (принято всего),
  `openConnections`.

## Тесты

`media/*.spec.ts` — разбор (RTP, SDP с образцом разведки, H.264, строка кодека, поток RTSP);
`rtsp-session.e2e.spec.ts` — сеанс на фейке со сжатыми сроками (`FAST`).
