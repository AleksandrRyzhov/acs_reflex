# Шаг 176. Разговор: голос оператора на терминал

**Этап:** 6, фаза T · **Зависит от:** [175] · **Тип:** серверный

## Цель

Оператор говорит в микрофон — человек у терминала слышит. Один разговор на терминал, кто говорит — видно другим,
разговор не держит очередь устройства.

Прочитай: [ADR-0033](../../adr/0033-intercom-operator-media.md), п. 3–6; **итоги разведки шага 173** (Д5, Д9, Д10,
Д12) — точный протокол `TwoWayAudio`.

## 1. Драйвер

В `AccessDeviceDriver` / `IsapiDriver` — короткие управляющие операции (идут через `DeviceLane` с приоритетом `door`):

- `openTalk(): Promise<{ sessionId: string | null }>` — `PUT /ISAPI/System/TwoWayAudio/channels/1/open`;
- `closeTalk(sessionId)` — `…/close`.

Долгий поток звука — **не** через `DeviceLane`: отдельный класс `TalkAudioSink` (`modules/intercom/talk/`) со своим
`DigestContext` (как поток событий), `PUT …/audioData` по протоколу из разведки (один долгий запрос с телом-потоком
`ReadableStream` и `duplex: 'half'` — или куски; как подтвердила Д5). Тела не логируются.

`InMemoryDriver` — заглушки; фейковый ISAPI-терминал — `open`/`close`/`audioData` (принимает и считает байты,
отвечает `busy` на второй `open` — как Д12).

## 2. `IntercomTalks` — `modules/intercom/talk/intercom-talks.ts`

- Состояние в памяти: `deviceId → { talkId, userId, userName, startedAt, lastAudioAt, sink }`.
- `start(deviceId, user)`: занято другим → `intercom.talkBusy` (`params`: имя говорящего); терминал недоступен →
  `intercom.deviceUnavailable`; иначе `openTalk` → `TalkAudioSink.open` → `talkId` (случайный, 128 бит).
- `push(talkId, user, seq, chunk)`: только владелец; куски с `seq` по порядку (дубль — игнор, пропуск — тишина не
  вставляется); кусок ≤ 1600 байт (200 мс µ-law); пишет в `sink` без накопления больше 1 с (затор — бросать старое).
- **Автозавершение:** нет звука 10 с; дольше `talkTime` терминала (`operationTime`, разведка) — не больше 300 с;
  закрыт медиапоток этого оператора; выход/отзыв права; устройство отключилось.
- `stop(talkId)`: `sink.close` → `closeTalk` (ошибка закрытия — в лог, состояние всё равно очищается).
- Аудит: `intercom.talkStarted` и `intercom.talkEnded` (длительность, причина завершения словами из словаря) —
  транзакции `withDomainEvents`, после фактического открытия/закрытия.
- Транзитный SSE `intercom.talkChanged { deviceId }` (троттлинг как у остальных транзитных) — экран показывает «говорит
  Петров».

## 3. API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `POST /intercom/:deviceId/talk` | `intercom.use` | — | `{ talkId }` |
| `POST /intercom/talk/:talkId/audio` | `intercom.use` | сырое тело `application/octet-stream` ≤ 1600 байт, заголовок `X-Seq` | 204 |
| `DELETE /intercom/talk/:talkId` | `intercom.use` | — | 204 |
| `GET /intercom/:deviceId/status` | `intercom.use` | — | `{ talking: { userName, startedAt } \| null; viewers: number; online: boolean }` |

- `audio` вызывается ~10 раз в секунду: никакого аудита и записи в БД на кусок, никакого лога. CSRF проверяется как
  у любого `POST` (заголовок шлёт клиент).
- Сырое тело — так же, как фото сотрудника и `POST /verify`, с лимитом размера на маршруте.

## Тесты

`intercom-talk.e2e.spec.ts` (фейковый ISAPI):

- «старт → куски доходят до терминала в порядке seq → стоп; open/close на терминале»;
- «второй оператор — 409 talkBusy с именем»;
- «чужой talkId — 403/404»; «кусок больше 1600 — 413/400»;
- «10 с без звука — разговор закрыт, аудит с причиной»;
- «предел talkTime — закрыт»;
- «устройство отключилось — закрыт»;
- «дверь открывается во время разговора (POST /devices/:id/door) без ожидания» — проверка, что разговор не держит
  `DeviceLane`;
- «отзыв права — разговор закрыт».

## Ограничения

- Звук не сохраняется и не логируется.
- Эхоподавление — в браузере (шаг 177), сервер звук не обрабатывает.

## После

- `docs/modules/intercom.md` — разговор, автозавершение, API; `docs/modules/devices.md` — операции драйвера.
- `[x]` в PROGRESS, заметка, коммит.
