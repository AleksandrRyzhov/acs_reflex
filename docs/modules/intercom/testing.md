# Модуль intercom — ограничения, фейки и тесты

Часть документа модуля, оглавление — [intercom.md](../intercom.md).

## Ограничения

- Ничего не пишется ни на диск, ни в лог, ни в БД: ни кадры, ни звук, ни сессии, зрители и разговоры (только
  память). В журнал — только начало и конец разговора.
- Сервер звук не обрабатывает: эхоподавление — в браузере (`getUserMedia` с `echoCancellation`).
- Микрофон браузер даёт только в защищённом контексте и только если его не запретил `Permissions-Policy`:
  `deploy/nginx/nginx.conf` — `microphone=(self)`.
- Медиа идёт мимо `DeviceLane` (ADR-0033, п. 5): долгое соединение заняло бы очередь, и дверь ждала бы конца просмотра.
- Без `ffmpeg` и библиотек: RTSP, RTP, SDP, H.264 — свой код на встроенном в Bun.
- Буфер разбора ограничен: ответ RTSP — не больше 64 КБ с телом, кадр `$` — не больше 64 КБ самим форматом; мусор в
  потоке рвёт соединение (`protocol`).
- Терминал держит **6** сессий RTSP, седьмую рвёт без ответа (разведка 173, Д7): «одна сессия на устройство» — дело
  хаба.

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
- Как терминал: на `GET_PARAMETER` — `405` (`getParameterStatus` — другой ответ); перед каждым IDR, кроме
  первого, — два пустых пакета со своей нумерацией `seq` (с 17000).
- `video` — вместо синтетики настоящий H.264 Annex B по кругу (`loadTestPattern()` — `testing/assets/test-pattern.h264`,
  640×360, 4 с, без B-кадров; `annexBAccessUnits` режет его на кадры, длинные NAL — FU-A): окно разговора на
  dev-сервере (`bun run dev:devices`) показывает картинку.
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

Разговор: `talk/talk-audio-sink.spec.ts` — заголовки и подпись, предел длины, затор, отказы в ответе,
неверный пароль, только Basic, тайм-аут, HTTPS с чужим и незакреплённым сертификатом (сырые серверы `node:net` и
фейк); `intercom-talk.e2e.spec.ts` — через HTTP на фейковых терминалах (обычный с RTSP, с `talkTime` 1 с, HTTPS):
порядок кусков, запас 300 мс, занятость, 404/413/400, каждая причина автозавершения, дверь во время разговора,
застрявший канал, повторный старт.

Фейковый ISAPI-терминал (разговор): `PUT TwoWayAudio/channels/1/open` (`sessionId`; занят — 400 `invalidOperation`),
`…/close` (без `sessionId` — освобождает любой; с чужим — `invalidOperation`, ответ терминала на чужой не снимался),
`PUT …/audioData` — подпись по заголовкам, тело читается потоком мимо общего разбора и копится (`talkAudio`; в
`journal` тело пустое), ответ — в конце тела (Bun закрывает соединение, отдав ответ раньше). `talkTimeSeconds` —
`talkTime` в `VideoIntercom/operationTime`; `holdTalkChannel()` — застрявший сеанс, `cutTalkAudio()` — обрыв приёма,
`talkCalls`, `talkSession`, `talkAudioConnections`.

SIP-станция: `sip/sip-message.spec.ts`, `sip-digest.spec.ts`, `sip-transactions.spec.ts` — разбор,
digest и таймеры на ручных часах; `sip-station.e2e.spec.ts` — настоящий UDP и фейк `testing/fake-sip-terminal.ts`.

Вызов: `intercom-calls.e2e.spec.ts` — фейковый SIP-терминал, фейковый ISAPI и SSE-клиенты тестов. Медиа RTP нет.

«Центр»: `intercom-center-call.e2e.spec.ts` — поток событий фейкового ISAPI открыт (`streamHeartbeatMs`). Фейк: `ring({ current })` — часть `voiceTalkEvent` `request` и строка `5/0x33` (у досланной — без строки), `cancelCall({ current })`, `PUT VideoIntercom/callSignal` — 200 и запись в `callSignals`, `GET callStatus` — всегда `idle`. Разбор части — `devices/events/event-stream.spec.ts` на образцах разведки.
