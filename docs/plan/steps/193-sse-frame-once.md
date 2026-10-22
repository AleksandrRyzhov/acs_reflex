# Шаг 193. Кадр SSE собирается один раз на всех

**Этап:** вне плана · **Зависит от:** [192] · **Тип:** сервер, производительность ·
[ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), п. 3

## Цель

Работа сервера на событие не растёт с числом соединений сверх одного `write`: права, кодирование, таймеры —
один раз. Повисший клиент не съедает память процесса.

Прочитай: `modules/sse/sse.hub.ts`, `sse.controller.ts`, `outbox.dispatcher.ts`, `transient-events.publisher.ts`.

## 1. Права — `Set` при регистрации

`SseConnection.visibleTypes: ReadonlySet<EventType>` — считается в `SseHub.register` из `permissions`
(`new Set(visibleEventTypes(permissions))`); поле `permissions` остаётся (догон). `broadcast` и `broadcastTransient` —
`connection.visibleTypes.has(type)`. Для транзитных `visibleEventTypes` уже включает их (они в каталоге) — проверить
тестом, что транзитный кадр без права не уходит, как раньше.

## 2. Буфер — один на всех

- `broadcast`/`broadcastTransient`: `const chunk = Buffer.from(payload)` до цикла, в цикле `write(chunk)`.
- Heartbeat — в хабе: один `setInterval(DEFAULT…)`, один буфер `HEARTBEAT_FRAME` (константа модуля), пишется во все
  соединения; там же `disconnectExpired(Date.now())` из шага 192 (свой таймер шага 192 убрать). Интервал — токен
  `SSE_HEARTBEAT_INTERVAL_MS` (хаб получает его через `@Inject`; e2e его уже подменяет). Таймер `unref`, стоп в
  `onModuleDestroy`. Из `SseController` таймер на соединение удалить.
- Догон (`SseController.writeReplay`): все кадры склеить в одну строку и один `write`.

## 3. Медленный клиент

`SSE_MAX_BUFFERED_BYTES = 1024 * 1024` в `sse.constants.ts`. Перед записью: `connection.response.writableLength >
SSE_MAX_BUFFERED_BYTES` → `disconnect(connection.id)` и дальше. Браузер переподключится с `Last-Event-ID`. Комментарий:
почему разрыв, а не пропуск кадра (пропуск — тихая потеря данных у клиента).

## 4. Диспетчер — только нужные колонки

`OutboxDispatcher.loadEvents`: `select` — `id`, `occurredAt` и поля `ENTITY_ID_FIELDS` (тип — `Pick`); в шаге 194 сюда же
добавятся `actorUserId`, `actorNameSnapshot`, `actorLoginSnapshot`, `summary`.

## Тесты

`sse.hub.spec.ts`:
- `broadcast` в три соединения пишет **один и тот же** объект `Buffer` (`toBe` между вызовами `write` моков);
- соединение с `writableLength` больше предела закрывается и уходит из реестра, остальные получают кадр;
- heartbeat: хаб с интервалом 20 мс пишет буфер heartbeat во все соединения (фейковые `response` с `write`/`end`).

`sse.controller.e2e.spec.ts` — существующие тесты heartbeat и догона зелёные без правок по смыслу.

## Документация

`docs/modules/journal-sse.md`, строка `SseHub`: «кадр кодируется один раз; heartbeat — один таймер хаба; соединение с
буфером > 1 МиБ закрывается».
