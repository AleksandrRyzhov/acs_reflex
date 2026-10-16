# Шаг 189. Накопленное для сводок — таблица и запись

**Этап:** 5, фаза S · **Зависит от:** [185] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-17

## Цель

События, которые ждут сводки (письмо «раз в 60 минут», всплеск проходов в Telegram, «получено N событий за время
без связи»), пока живут только в памяти. Здесь — таблица для них и запись пачками тем же хранилищем; подключение
к сводкам — шаг 190.

Прочитай: [ADR-0035](../../adr/0035-durable-notification-delivery.md), п. 9; шаги 183–185; `mail/mail-digest.ts`
(`MailDigestItem`, корзины), `router/burst-folder.ts` (`BurstItem`), `router/notification-router.ts` (`addStale`,
`StaleBucket`).

## 1. Таблица — `notification_fold_items`

| Колонки | Ограничения |
|---|---|
| `id uuid` PK (задаёт код), `kind` (`digest` / `burst` / `stale`), `rule_id` → `notification_rules` **Cascade**, `recipient_id` → `notification_recipients` **Cascade**, `device_id? uuid` (без FK: ключ сводки `stale`), `device_name?`, `due_at`, `occurred_at`, `priority`, `icon`, `text`, `door?`, `direction?`, `passage_like bool`, `photo_device_id?`, `photo_serial_no?`, `photo_device_time?`, `outbox_id?` → `notification_outbox` **Cascade** | CHECK `kind`, `priority`; `device_id` задан ⇔ `kind = 'stale'`; кадр — все три или ни одной; индексы `rule_id`, `recipient_id`, `outbox_id` |

Что кладёт каждый вид:

| `kind` | `text` | прочее |
|---|---|---|
| `digest` (почта) | название события (`MailDigestItem.event`) | `icon`, `door`, `direction`, ключ кадра (отметка «есть кадр») |
| `burst` (Telegram) | строка сводки («14:02 Иванов И. И. → Офис») | `passage_like`, `priority` |
| `stale` | пусто | `device_id`, `device_name`, `occurred_at` (сводка считает число и от-до) |

## 2. Хранилище — `delivery/fold-store.ts`

`FoldStore` — по образцу `OutboxStore` (шаг 184), но **без отсрочки**: строка ждёт сводки минимум 30 с, пишется на
ближайшем тике (раз в секунду, одной транзакцией `createMany`).

```ts
interface FoldItem { id; kind; ruleId; recipientId; deviceId?; deviceName?; dueAt: Date; occurredAt: Date;
  priority; icon; text; door?; direction?; passageLike; photoKey? }
class FoldStore {
  add(item: FoldItem): void;                       // в пачку
  /** Сборка сводки: строки уже в БД — удалить (или привязать к сообщению), ещё нет — забыть. */
  consume(ids: readonly string[], attachTo?: string): void;
  flushAll(): Promise<void>;
  loadPending(): Promise<FoldItem[]>;              // без outbox_id, по occurred_at
}
```

- `consume(ids)` без `attachTo` — удаление пачкой; с `attachTo` (id сообщения очереди) — `UPDATE … SET outbox_id`
  в той же пачке, **после** записи самого сообщения (порядок внутри транзакции: сообщения → строки сводок → привязка →
  удаление). Сообщение ещё не записано (ушло быстрее 3 с) — привязывать не к чему: строки удалить.
- Удалённое правило или получатель — FK отвергнет вставку: как у `OutboxStore`, перед вставкой проверить, что правило
  и получатель есть.
- Запись `OutboxStore` и `FoldStore` — **одной** транзакцией на тике: проще всего — `FoldStore` отдаёт свою пачку, а
  `OutboxStore.writeBatch` пишет обе. Как именно — реши сам, запиши в progress-log.

## Тесты

`delivery/fold-store.spec.ts` (БД — `createIsolatedPrisma`, `VirtualClock`):

- «строки сводки пишутся пачкой раз в секунду»;
- «consume без сообщения удаляет строки»;
- «consume с сообщением привязывает строки, а не копирует»;
- «удаление правила удаляет накопленное»;
- «удаление сообщения очереди удаляет привязанные строки»;
- «kind stale без device_id — отказ» (CHECK);
- «loadPending — только непривязанные, по времени события».

## Готово, когда

- `bun run test`, `bun run typecheck` — зелёные; проверка кириллицы — пусто.
- `docs/DATA_MODEL.md` — таблица; `docs/modules/notifications.md` — «Структура».
- `[x]` у 189, заметка, коммит «Шаг 189: …».
