# Шаг 184. Хранилище неотправленного: запись с отсрочкой и пачками

**Этап:** 5, фаза S · **Зависит от:** [183] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

Класс `OutboxStore`, который кладёт ждущее сообщение в таблицы шага 183 и удаляет доставленное, бережёт носитель:
сообщение, ушедшее быстрее 3 с, в БД не пишется вовсе; запись и удаление — пачкой раз в секунду. Очередь его ещё не
вызывает (шаг 185).

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 2–4; шаг 183; `delivery/delivery-types.ts`,
`delivery/outbox-clock.ts`, `testing/virtual-clock.ts`; `devices/events/passage-photo-storage.ts` (`PassagePhotoKey`,
`find`).

## 1. Ключ кадра в сообщении — `delivery/delivery-types.ts`

В `OutgoingNotificationBase` добавь `readonly photoKey?: PassagePhotoKey` (рядом с `photo`): по нему сохранённое
сообщение после перезапуска найдёт кадр. Заполнять его будет маршрутизатор в шаге 185.

## 2. Интерфейс и константы — `delivery/outbox-store.ts`

```ts
export interface StoredMessage { readonly id: string; readonly message: OutgoingNotification }

export interface OutboxPersistence {
  track(id: string, message: OutgoingNotification): void;  // поставлено
  settle(id: string): void;                                // итог получен
  flushAll(): Promise<void>;                               // остановка: записать всё сейчас
  loadPending(): Promise<StoredMessage[]>;                 // запуск
}
export const OUTBOX_STORE = Symbol('OUTBOX_STORE');
export const nullOutboxStore: OutboxPersistence;           // ничего не делает; loadPending → []
export const OUTBOX_STORE_SETTINGS = Symbol('OUTBOX_STORE_SETTINGS');
export const DEFAULT_OUTBOX_STORE_SETTINGS = { persistAfterMs: 3_000, flushMs: 1_000 };
/** Сохраняется: получателю из таблицы и без особого вида письма (код, сводка почты). */
export function isPersistable(m: OutgoingNotification): boolean {
  return m.recipientId !== undefined && m.mail === undefined;
}
```

## 3. Класс `OutboxStore`

Зависимости: `PrismaService`, `OutboxRepository`, `PassagePhotoStorage` (через `@Inject(PassagePhotoStorage)`, тип
`Pick<PassagePhotoStorage, 'find'>` — тест подставит свой), `OUTBOX_CLOCK`, `OUTBOX_STORE_SETTINGS`.

**Состояние в памяти:**

```ts
interface Tracked {
  readonly message: OutgoingNotification;
  readonly trackedAt: number;            // clock.now() при track
  state: 'waiting' | 'writing' | 'saved';
  settled: boolean;                      // итог пришёл, пока строка писалась
}
tracked: Map<string, Tracked>;
deletions: Map<string, string | null>;  // записанные с итогом: id → id документа
documents: WeakMap<OutgoingDocument, { id: string; saved: boolean }>;  // один PDF на всех — одна строка
```

**Переходы:**

| Событие | `waiting` | `writing` | `saved` |
|---|---|---|---|
| `settle(id)` | удалить из `tracked` (в БД не попадёт) | `settled = true` | удалить из `tracked`, добавить в `deletions` |
| пачка записана | — | `settled` → в `deletions`; получателя нет → забыть; иначе → `saved` | — |
| пачка не записалась | — | `settled` → забыть; иначе → `waiting` | — |

**Цикл:** таймер идёт, **только пока есть работа** (есть `waiting` или `deletions`): `wake()` запускает
`run()` — `while (есть работа) { await clock.sleep(flushMs, abort.signal); await write(false) }`; по завершении
цикла, если работа появилась, — снова `wake()`. Записи идут **по одной** (цепочка промисов `writes`), чтобы тик и
остановка не писали одно и то же дважды.

**Пачка (`writeBatch(all)`)** — одна транзакция `prisma.$transaction` (аудита нет — прямой `$transaction` разрешён):

1. Отобрать `waiting`, ждущих `>= persistAfterMs` (при `all` — всех); пометить `writing`. Взять копию `deletions`.
   Пусто и то, и другое — выйти без транзакции.
2. `existingRecipientIds` — получателя удалили, пока сообщение ждало: такие не писать (иначе FK отвергнет всю пачку).
3. Документы: у каждого `message.document` — id из `documents` (новый — `Bun.randomUUIDv7()`); ещё не `saved` — в
   `insertDocuments` один раз.
4. `insertDocuments`, `insertMessages`, `deleteMessages(ids из deletions, их документы)`.
5. Успех — переходы из таблицы, документы → `saved`, взятые `deletions` убрать. Ошибка — переходы «не записалась»,
   в лог `ThrottledLog.warn('write', 'Notification outbox not saved: <имя ошибки>')`; при `all` — ещё
   `logger.error` с числом потерянных.

**`flushAll()`**: `closed = true`, остановить цикл (`abort`), дождаться его, `write(true)`. После — `track` ничего
не делает.

**`loadPending()`**: `repository.findAll` → сообщения; каждое — в `tracked` как `saved`. Документ с одним id —
**один объект** на все сообщения (и в `documents` как `saved`). Кадр — `photoKey` и
`photo: () => photos.find(key) → Bun.file(path).bytes()` (или `null`), без ожидания. `content.at` —
`row.at.toISOString()`.

Тексты сообщений, адреса, id чатов — **не логировать**.

## 4. Модуль

`notifications.module.ts`: `OutboxRepository`, `OutboxStore`, `{ provide: OUTBOX_STORE, useExisting: OutboxStore }`,
`{ provide: OUTBOX_STORE_SETTINGS, useValue: DEFAULT_OUTBOX_STORE_SETTINGS }`; строка в комментарии модуля.

## Тесты

`delivery/outbox-store.spec.ts`: БД — `createIsolatedPrisma('outbox-store')`, время — `VirtualClock`, кадры —
`{ find: async () => путь к временному файлу }`. Хранилище создаётся руками:
`new OutboxStore(prisma as never, new OutboxRepository(), photos, clock, { persistAfterMs: 3_000, flushMs: 1_000 })`.

- «сообщение, ушедшее быстрее 3 с, в БД не пишется» — `track`, `advance(2_000)`, `settle`, `advance(5_000)` → 0 строк;
- «ждущее дольше 3 с записывается одной пачкой» — 3 сообщения → после `advance(4_000)` 3 строки;
- «доставленное удаляется пачкой»;
- «итог во время записи — строка удалена следующей пачкой»;
- «документ один на всех получателей и удаляется с последним сообщением»;
- «строки текста и кадр восстанавливаются как были» — `loadPending` нового хранилища: те же `content`, `source`,
  `createdAt`, `photo()` отдаёт байты файла;
- «удалённый получатель не ломает пачку» — сообщение удалённому не пишется, остальные пишутся;
- «нет БД — запись на следующем тике» — подставь репозиторий, у которого `insertMessages` первый раз бросает;
- «flushAll пишет всё сразу, после него track не пишет».

## Подсказки исполнителю

- `VirtualClock.advance(ms)` сам будит паузы по порядку; после него можно сразу читать БД.
- Транзакция Prisma с адаптером — `await prisma.$transaction(async (tx) => …)`; репозиторию передавай `tx`.
- `Uint8Array` в `Bytes` — приведение `as Uint8Array<ArrayBuffer>` (как в шаге 183).
- Не делай таймер `setInterval`: тест на виртуальных часах его не увидит, а на Pi он будил бы процесс впустую.

## Готово, когда

- `bun run test`, `bun run typecheck` — зелёные; проверка кириллицы — пусто.
- `docs/modules/notifications.md`: в «Структуре» — `outbox-store.ts`, `outbox.repository.ts`; в «Очереди доставки» —
  абзац «Хранилище неотправленного» (что пишется, когда, что нет).
- `[x]` у 184, заметка, коммит «Шаг 184: …».
