# Модули audit, events, journal, sse — журнал и живые обновления

`packages/server/src/modules/{audit,events,journal,sse}/`, `common/events/` · ADR:
[0006](../adr/0006-poke-in-with-domain-events.md), [0007](../adr/0007-sse-heartbeat-event-and-watchdog.md),
[0008](../adr/0008-events-partitioning.md), [0013](../adr/0013-transient-sse.md),
[0020](../adr/0020-audit-committed-signal.md), [0023](../adr/0023-unified-events-journal.md)

Поток целиком — [DATA_FLOW §1](../DATA_FLOW.md#1-действие-оператора--журнал--живое-обновление-ui).

## Три механизма событий — не путать

| Механизм | Хранение | Пишет | Читает |
|---|---|---|---|
| **Журнал** `events` | БД, бессрочно, только `INSERT` | `AuditWriter` (аудит), `DeviceEvents` (терминал) | `JournalService`, `PhotoControlService` |
| **Доменные события** (`DomainEventMap`) | память процесса | только `withDomainEvents` после коммита | подписчики: сброс кэшей прав/сессий, `SyncTrigger` |
| **SSE** | `event_outbox` (минуты) / транзитные — нигде | `AuditWriter` (outbox), `TransientEventsPublisher` | браузер → `invalidateQueries` |

## audit — `AuditWriter`

- `write(tx, {type, actor, context?, target?, params?, affectedCount?})` — **только** с `TransactionClient`; `context` — IP и User-Agent запроса.
- Пишет строку `events` (снимки имён, `summary` по шаблону из каталога) и строку `event_outbox`.
- Собирает `AuditCommittedEntry` (ids затронутых сущностей) в `WeakMap` по `tx` → `withDomainEvents` эмитит
  `audit.committed`.
- Типы — `EVENT_CATALOG` в `shared/src/events/catalog.ts` (около 74 типов: `requiredPermission`, шаблон, severity,
  `transient`).

## common/events — `withDomainEvents`

```ts
withDomainEvents(prisma, domainEvents, outbox, async (tx) => {
  // repository.*(tx), audit.write(tx, …)
  return { result, events?: [...] };
}, { timeout? });
```

После коммита: `emitAll(events)` → `emit('audit.committed')` → `outbox.poke()`. **Единственная** точка «после
коммита». Транзакция с `audit.write` без неё — ошибка ревью. Транзакции без аудита (подготовка раунда синхронизации)
открывают `$transaction` напрямую.

`DomainEventMap`: `user.permissionsChanged`, `user.deactivated`, `user.deleted`, `audit.committed`. Новое
событие добавляется только вместе с подписчиком.

## events — партиции

`EventsPartitionService`: при старте и раз в сутки создаёт месячные партиции `events_YYYY_MM` (UTC) с запасом
вперёд на 2 месяца; `ensurePartitionsFor(dates)` — до вставки событий терминала с «далёким» временем. Хранение бессрочное,
партиции не удаляются.

## journal — чтение единого журнала

`JournalService.getPage(query, permissions)`: лента `ORDER BY occurred_at DESC, id DESC` (keyset-курсор), фильтры
по периоду, видам аудита и кодов терминала, сотрудникам, устройствам, подразделениям (с поддеревьями), авторам,
поиску. Видимые типы пересекаются с правами оператора. Имена разрешаются при чтении одним запросом на вид (текущие
или снимок). Параметр `after` — живой хвост ленты.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/events` | `journal.view` | `journalQuerySchema` | `JournalPage` (записи `kind: 'audit' \| 'access'`) |
| `GET /api/events/passage-outcomes` | `journal.view` | — | `PassageOutcomeMark[]` за 10 мин (≤ 500) |
| `GET /api/events/door-alarms` | `journal.view` | — | `AccessJournalEntry[]` свежих тревог двери (≤ 20) |
| `GET /api/events/:deviceId/:serialNo/:time/photo` | `journal.view` | `journalPhotoParamsSchema` | JPEG кадра прохода |

## sse — поток

| Компонент | Роль |
|---|---|
| `SseController` `GET /api/sse` | `@SessionOnly` (без права: события фильтруются по правам внутри потока), регистрирует соединение с эффективными правами, догон по `Last-Event-ID` |
| `SseHub` | Реестр соединений (≤ 10 на пользователя, ≤ 100 всего), `broadcast` с фильтром по правам |
| `OutboxDispatcher` | Опрос `event_outbox` 500 мс + `poke()`; `replay` ≤ 500, иначе `sse.resyncRequired`; очистка outbox раз в минуту, граница — `event_outbox_cursor` |
| `TransientEventsPublisher` | Транзитные кадры без БД, троттлинг по ключу (последний сигнал в окне обязательно доходит) |

Транзитные типы: `device.statusChanged`, `device.syncProgress`, `journal.appended`, `journal.doorAlarm`,
`journal.passageDecided`, `photoControl.passage`. Служебные (одному соединению): `sse.heartbeat` (25 с),
`sse.resyncRequired`.

Кадр содержит тип и id сущностей, но не данные. Клиент перечитывает данные сам (`SSE_INVALIDATION_MAP`).
