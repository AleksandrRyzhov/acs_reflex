# Шаг 174. RTSP-клиент и разбор H.264 / G.711

**Этап:** 6, фаза T · **Зависит от:** [173] · **Тип:** серверный, без API

## Цель

Сервер забирает видео и звук терминала по RTSP (TCP, digest) и разбирает RTP в готовые кадры H.264 (Annex B) и куски
G.711µ — без перекодирования и без библиотек. Плюс фейковый RTSP-сервер для тестов.

Прочитай: [ADR-0033](../../adr/0033-intercom-operator-media.md), п. 2, 3, 5; **итоги разведки шага 173** (Д6, Д7) —
путь, SDP, где SPS/PPS, payload type звука; `devices/isapi/digest.ts` (готовые `parseDigestChallenge`,
`buildDigestAuthorization`).

## Файлы — `packages/server/src/modules/intercom/media/`

```
rtsp-connection.ts     TCP (Bun.connect), запросы RTSP, приём перемешанных ответов и кадров `$`
rtsp-session.ts        OPTIONS → DESCRIBE (digest) → SETUP (interleaved) → PLAY → keep-alive → TEARDOWN
sdp.ts                 разбор SDP: треки, payload types, sprop-parameter-sets, control-URL
rtp.ts                 заголовок RTP (версия, padding, extension, CSRC, marker, PT, seq, ts)
h264-depacketizer.ts   NAL (1–23), STAP-A (24), FU-A (28) → AccessUnit
avc-codec-string.ts    SPS → 'avc1.PPCCLL' для WebCodecs
```

### RTSP

- URL — `rtsp://<host>:554/Streaming/Channels/<канал>` (подтверждено разведкой — если иначе, бери из Д6). Логин и
  пароль — те же, что у ISAPI (расшифровка — `DeviceSecretCipher`, как у `DeviceClients`), **в лог не попадают**;
  в лог — метод, статус, `deviceId`.
- Digest — общие функции `devices/isapi/digest.ts` (`uri` — RTSP URL, метод — RTSP). Второй 401 подряд —
  `RtspAuthError`, без повторов (терминал блокирует IP после ~5 отказов — ловушка из devices.md).
- `SETUP` с `Transport: RTP/AVP/TCP;unicast;interleaved=0-1` (видео) и `2-3` (звук); `Session` с `timeout`.
- Поток TCP: ответы RTSP и кадры `$<канал><длина 2 байта><данные>` идут вперемешку — разбор по буферу с ограничением
  размера (кадр > 64 КБ или мусор — разрыв соединения с ошибкой).
- Keep-alive: `GET_PARAMETER` каждые `min(timeout/2, 30)` с.
- `close()`: `TEARDOWN` (таймаут 1 с) и закрытие сокета. Обрыв — событие `closed(reason)` подписчику.
- Таймауты: соединение 5 с, ответ на запрос 5 с, тишина в потоке 5 с → `closed('stalled')`.

### H.264

- Пакеты по `seq`; разрыв последовательности → текущий кадр бросить и **ждать следующий IDR** (декодер в браузере
  иначе рисует мусор).
- FU-A собирается по `S`/`E`-битам; STAP-A раскладывается на NAL.
- Граница кадра — бит `marker` или смена `timestamp`.
- `AccessUnit { timestamp90k: number; keyframe: boolean; data: Uint8Array /* Annex B: 00 00 00 01 + NAL … */ }`.
- SPS/PPS: из SDP (`sprop-parameter-sets`) и из потока (последние увиденные); к каждому IDR, перед которым их нет,
  — добавить в начало. Без SPS — кадры не отдавать.
- `avcCodecString(sps)` — байты профиля, ограничений и уровня → `avc1.4d001f` и т. п.

### G.711µ

Полезная нагрузка RTP звукового трека — как есть: `AudioChunk { timestamp8k: number; data: Uint8Array }`.
Декодирует браузер (шаг 177).

## Фейковый RTSP-сервер — `testing/fake-rtsp-server.ts`

`startFakeRtspServer({ username, password })` на порту 0 (`Bun.listen`): OPTIONS, DESCRIBE (сначала 401 с digest,
затем SDP), SETUP, PLAY, GET_PARAMETER, TEARDOWN. После PLAY шлёт синтетику 25 к/с: SPS/PPS (настоящие байты SPS
720p — возьми из SDP образца разведки, если он там есть; иначе — известный SPS профиля Main 3.1), IDR раз в 50 кадров
(разбит на FU-A), остальные — P-кадры одиночными NAL; звук PCMU 50 пакетов/с. Сценарии: `dropPacket(seq)`,
`stall()`, `closeAfter(ms)`, «неверный пароль». Содержимое NAL — случайные байты (декодировать не нужно).

## Тесты

- `rtp.spec.ts`, `sdp.spec.ts` — разбор (в т. ч. extension и padding; SDP из образца разведки).
- `h264-depacketizer.spec.ts`, по имени: «одиночный NAL»; «STAP-A раскладывается»; «FU-A собирается»; «потерянный
  пакет — кадр брошен, ждём IDR»; «SPS/PPS добавляются к IDR»; «граница кадра по marker и по timestamp»;
  «без SPS кадры не отдаются».
- `avc-codec-string.spec.ts` — несколько SPS → строки.
- `rtsp-session.e2e.spec.ts` (фейк): «digest и PLAY, приходят кадры и звук»; «неверный пароль — RtspAuthError после
  одного повтора»; «keep-alive идёт»; «тишина 5 с — stalled»; «close шлёт TEARDOWN».

## Ограничения

- Никакой записи медиа на диск и в лог.
- Без `ffmpeg` и библиотек.

## После

- `docs/modules/intercom.md` — новый файл модуля: медиа-путь (схема `mermaid`: терминал → RTSP → сервер →
  браузер), ограничения, фейк.
- `[x]` в PROGRESS, заметка, коммит.
