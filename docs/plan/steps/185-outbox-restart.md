# Шаг 185. Очередь сохраняет неотправленное и досылает после перезапуска

**Этап:** 5, фаза S · **Зависит от:** [184] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

Очередь доставки отдаёт ждущие сообщения хранилищу шага 184, при остановке сервера ничего сохраняемого не
выбрасывает, а при запуске досылает сохранённое — первым, в прежнем порядке.

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 1–4; шаг 184; `delivery/notification-outbox.ts`
целиком; [docs/modules/notifications.md, «Очередь доставки»](../../modules/notifications/delivery.md#очередь-доставки).

## 1. Очередь — `delivery/notification-outbox.ts`

1. **Конструктор**: третий параметр `@Optional() @Inject(OUTBOX_STORE) store: OutboxPersistence = nullOutboxStore`
   — тесты без БД создают очередь как раньше: `new NotificationOutbox(directory, clock)`.
2. **`Entry`**: поле `readonly id: string | null` — id копии в БД; `null` — не сохраняется (`isPersistable` ложно).
3. **`enqueue`**: `id = isPersistable(message) ? Bun.randomUUIDv7() : null`; после `push` — `store.track(id, message)`;
   **до** `trimOverflow` (переполнение может сразу выбросить его же).
4. **Итог → `store.settle(id)`** — вспомогательный `finish(entry)` во **всех** местах, где сообщение получает итог:
   отправлено (`sent`); `drop` из `resolve` (`recipientInactive`); нет транспорта (`channelNotConfigured`);
   `recipientGone` — само сообщение **и** все остальные получателя; `rejected`; `expired` в `postpone`; выброшено
   переполнением; заменённое «Пропущено N» (новое «Пропущено N» — тоже сохраняемое: `track`). `retrying` — не итог.
5. **Остановка `onModuleDestroy`** — новый порядок:
   1. хуки `onStopping` (как было);
   2. `stopping = true`; несохраняемые (`id === null`) не-тревоги — выбросить с `shutdown` (как было);
      **сохраняемые не выбрасывать**;
   3. `head()` при `stopping` пропускает всё, кроме тревог: досылаются только тревоги, не дольше `SHUTDOWN_GRACE_MS`;
   4. очередям без тревог — прервать паузу (у `RecipientQueue` поле `interrupt: AbortController | null`; все
      `clock.sleep` цикла `drain` — через `pause(queue, ms)` с `AbortSignal.any([abort.signal, interrupt.signal])`),
      иначе остановка ждала бы 5 с впустую;
   5. ожидание (как было), `abort`, разбудить ждущих слот канала;
   6. `await store.flushAll()`; `closed = true`;
   7. в лог — только числа: `Notification outbox stopped: N saved for restart, M dropped, K alarms undelivered`.
6. **`enqueue` во время остановки**: несохраняемое — `shutdown` (как было); сохраняемое — принимается до `closed`
   (уйдёт в БД с остальным); после `closed` — `shutdown`.
7. **Запуск**: `onApplicationBootstrap()` (после того как транспорты зарегистрировались в `onModuleInit`) запускает
   `restore()` и сохраняет промис; `whenRestored()` отдаёт его — для тестов.
   `restore()`: `store.loadPending()`; ошибка — одна строка `warn` и повтор через `RESTORE_RETRY_MS` (10 с) до
   остановки. Прочитанное — в очереди с **отрицательными** `seq` (`-N … -1`): раньше всего, что пришло после запуска,
   в прежнем порядке; затем `trimOverflow` и `startDrain` затронутых очередей; в лог
   `Notification outbox restored N unsent messages`.
8. Комментарий класса: что сохраняется, что теряется.

## 2. Маршрутизатор — `router/notification-router.ts`

Где собирается сообщение с кадром (`withPhoto && { photo: … }`), добавь `photoKey: row.photoKey`.

## Тесты

- `notification-outbox.spec.ts` (без БД, `FakeStore` — своя реализация `OutboxPersistence` в памяти, запоминает
  `track`/`settle`/`flushAll`):
  - тест «остановка досылает тревоги ≤ 5 с» заменить на «остановка: тревоги досылаются ≤ 5 с, остальное
    сохраняется» (обычное — не `dropped`, а осталось в `FakeStore` без `settle`; `flushAll` вызван);
  - «остановка без тревог не ждёт 5 с»;
  - «ответ бота и письмо с кодом не сохраняются» (нет `track`);
  - «итог удаляет копию: отправлено, получатель не активен, rejected, recipientGone — все сообщения получателя»;
  - «выброшенное переполнением удаляется из БД»;
  - «сохранённое встаёт раньше нового и в прежнем порядке» — `FakeStore.loadPending` отдаёт 2, до
    `onApplicationBootstrap` уже поставлено 1 новое → порядок отправки: 2 старых, затем новое.
- `notification-outbox.restart.spec.ts` (БД — `createIsolatedPrisma`, `VirtualClock`, подставной транспорт и
  справочник из `notification-outbox.spec.ts` — вынеси их в `testing/outbox-fakes.ts`, чтобы не копировать):
  - «остановка записывает всё неотправленное, новый запуск досылает» — очередь 1 + хранилище 1, транспорт «висит»,
    3 сообщения, `onModuleDestroy`; очередь 2 + хранилище 2 на той же БД, `onApplicationBootstrap` → все 3
    доставлены, таблица пуста;
  - «после перезапуска порядок и приоритет сохранены»;
  - «кадр после перезапуска загружается по ключу»;
  - «документ отчёта после перезапуска — те же байты и номер проверки».

## Подсказки исполнителю

- Найди все `this.record(` с итогом `sent` / `dropped` / `failed` — рядом с каждым, где сообщение уходит из очереди
  навсегда, должен быть `finish`. Записи журнала без постановки (`note`) — не трогать.
- `retrying` и `postpone` без выброса — сообщение остаётся, `finish` не нужен.
- `NotificationOutbox` уже `implements OnModuleDestroy` — добавь `OnApplicationBootstrap`.
- e2e рассылок (`telegram-*.e2e`, `notification-router.e2e`, `mail-*.e2e`) должны остаться зелёными без правки
  ожиданий: в них сообщения уходят быстрее 3 с и в БД не пишутся.

## Готово, когда

- `bun run test`, `bun run typecheck` — зелёные; проверка кириллицы — пусто.
- `docs/modules/notifications.md`, «Очередь доставки»: остановка, запуск, «что теряется при перезапуске» — только
  последние ~3 с при внезапном отключении питания; `docs/DATA_FLOW.md` — поток рассылки с хранилищем;
  ADR-0032 «Последствия» уже помечены ADR-0035 — проверь.
- `[x]` у 185, заметка, коммит «Шаг 185: …».
