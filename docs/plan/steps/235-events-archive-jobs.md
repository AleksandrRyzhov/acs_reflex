# Шаг 235. Перенос в архив и возврат: задача, автоархив, API

**Этап:** вне плана — хранение и архив ([ADR-0047](../../adr/0047-storage-retention-and-events-archive.md)) ·
**Зависит от:** 232, 233, 234 · **Тип:** серверный

## Цель

Пользователь с правом `system.storage` (и главный администратор) переносит в архив месяцы «до X» и возвращает «с
X». Перенос не переписывает строки, журнал и приём событий не стоят дольше 3 с. Автоархив раз в ночь уносит месяцы
старше срока из настроек. Обзор хранения и предпросмотр показывают архив.

Прочитай: ADR-0047, п. 8–15, 19; ADR-0006 (`withDomainEvents`); шаг 234 (`EventsArchiveState`,
`ensureBoundsConstraint`, очередь DDL `serialized`); `sse/transient-events.publisher.ts` (троттлинг по ключу);
`health` (`problems`).

## 1. Перенос одного месяца — `EventsArchiveMover`

`modules/events/events-archive-mover.ts`, методы `archiveMonth(month, actor)` и `restoreMonth(month, actor)`.
Оба выполняются через очередь DDL `EventsPartitionService.serialized`.

1. `ensureBoundsConstraint(partition)` — вне транзакции (может читать месяц секундами — это нормально).
2. `withDomainEvents(async (tx) => { … })`:
   - `SET LOCAL lock_timeout = '3s'`;
   - `ALTER TABLE events DETACH PARTITION "<p>"` → `ALTER TABLE events_archive ATTACH PARTITION "<p>" FOR VALUES
     FROM (…) TO (…)` (возврат — наоборот). Имя партиции — из каталога, границы — `Date.toISOString()` (как в
     `createPartition`), никаких строк от клиента в DDL;
   - `AuditWriter.write(tx, 'journal.monthArchived' | 'journal.monthRestored', { params: { month: 'ГГГГ-ММ',
     estimatedRows } })` — `reltuples` партиции, прочитанный до транзакции.
3. После коммита — `EventsArchiveState.refresh()`.

`lock_timeout` (`55P03`) — повтор через 10 с, всего 5 попыток, затем ошибка `storage.archiveLockTimeout`. Другие
ошибки — сразу наружу. Ни один путь не пишет `UPDATE`/`DELETE` по строкам журнала.

Типы аудита — в каталоге событий: `requiredPermission: 'system.view'`, шаблоны «Месяц {month} перенесён в архив»
/ «Месяц {month} возвращён из архива». Месяц в шаблоне — «март 2023» через функцию словаря.

## 2. Задача — `EventsArchiveJobs`

`modules/storage/events-archive-jobs.ts`:

- `start({ kind: 'archive', before } | { kind: 'restore', from }, actor)` — проверки ADR-0047, п. 12, затем список
  месяцев (архив — от самого старого оперативного до `before` не включая; возврат — от самого нового архивного вниз
  до `from` включительно). Пустой список — `storage.archiveNothingToMove` (422). Задача уже идёт —
  `storage.archiveBusy` (409);
- выполняется в фоне (`BackgroundWork`): месяцы по одному через `EventsArchiveMover`. Сбой месяца останавливает
  задачу, уже перенесённые остаются (это корректное состояние — ADR-0047, п. 14);
- состояние `ArchiveJob` (`shared/src/storage/archive.ts`): `{ id, kind, months: string[], done, current, status:
  'running' | 'done' | 'failed', error?: { code, message }, startedAt, finishedAt?, actor }`. Последняя задача
  хранится в памяти до следующей;
- после каждого месяца — транзитный кадр `storage.archiveProgress` (`{ ids: {} }` + `done/total/month`, право
  `system.view`, ключ троттлинга один);
- `onModuleDestroy` — дождаться текущего месяца, следующие не начинать.

Коды ошибок — в `shared/src/errors/codes.ts`: `storage.archiveTooRecent` (422, `fieldErrors.before`, `params.
minMonth`), `storage.restoreBelowAutoArchive` (409, `params.autoBoundary`), `storage.archiveBusy` (409),
`storage.archiveNothingToMove` (422), `storage.archiveLockTimeout` (503). Тексты — по-русски, понятные
администратору: «Журнал сейчас занят отчётом — перенос повторится позже».

«Месяц» в API — строка `ГГГГ-ММ` (Zod-схема `archiveMonthSchema`), месяцы — по UTC, как партиции.

## 3. Автоархив

`EventsAutoArchive` (`modules/storage/`): таймер раз в час. Если `eventsArchiveAfterMonths` не `null`, сейчас
02:00–05:00 по часам сервера и есть месяцы, целиком старше `начало текущего месяца (UTC) − N`, запускается задача
`archive` с `actor: null` (система). `storage.archiveBusy` — пропустить тик. Ещё одна проверка — сразу после
смены поля в настройках (`StorageSettingsService.onChange`), без ограничения по часам.

Сбой задачи автоархива — `logger.error` и признак `eventsArchiveFailing` для `problems` health (до первой удачной
задачи). Добавить код в `HEALTH_PROBLEMS` и в документацию health.

## 4. API

| Маршрут | Право | Тело | Ответ |
|---|---|---|---|
| `POST /storage/events-archive/archive` | `system.storage` | `{ before: 'ГГГГ-ММ' }` | `202 ArchiveJob` |
| `POST /storage/events-archive/restore` | `system.storage` | `{ from: 'ГГГГ-ММ' }` | `202 ArchiveJob` |
| `GET /storage/events-archive/job` | `system.view` | — | `ArchiveJob \| null` |
| `GET /events-archive/state` | `@SessionOnly` | — | `{ boundary: 'ГГГГ-ММ-01' \| null }` |

- `GET /events-archive/state` — в закрытый список `@SessionOnly` матричного теста прав, с комментарием «граница
  нужна отчётам и журналу без `system.view`, ADR-0047, п. 19».
- Обзор (`GET /storage`, шаг 233): `database.archive: { bytes, estimatedRows, oldestMonth, newestMonth } | null`,
  `database.boundary`, `job` (последняя задача).
- Предпросмотр (`POST /storage/settings/preview`): `archive: { months: string[], estimatedRows } | null` — что
  унёс бы автоархив с новым сроком.

## 5. Документы

[storage.md](../../modules/storage.md) — перенос, задача, автоархив, API, ошибки. [journal-sse.md](../../modules/journal-sse.md)
— транзитный `storage.archiveProgress`, типы аудита. Health — `eventsArchiveFailing`.

## Тесты

Integration и e2e — на изолированной базе с данными в 5 месяцах (фабрика строк терминала и аудита).

- Именованный тест «перенос не переписывает строки»: `xmin` и число строк месяца до и после `archiveMonth` равны;
  строки видны в `events_archive` и не видны в `events`.
- Именованный тест «возврат возвращает те же строки»: после `restoreMonth` — снова в `events`, `xmin` тот же.
- Именованный тест «архив — самые старые месяцы подряд»: `archive before=M3` → в архиве M1, M2; `restore from=M2` →
  в архиве M1; попытка вернуть M1 при включённом автоархиве со сроком, под который M1 попадает, —
  `storage.restoreBelowAutoArchive`.
- `storage.archiveTooRecent` для текущего и прошлого месяца (часы — подставные).
- Именованный тест «перенос не ждёт длинный запрос дольше lock_timeout»: второе соединение держит `ACCESS SHARE` на
  `events` (`BEGIN; SELECT … FROM events LIMIT 1;` без коммита) → `archiveMonth` после 5 попыток —
  `storage.archiveLockTimeout`, месяц на месте. Для скорости теста — интервал повторов через DI (100 мс).
- Аудит `journal.monthArchived` в одной транзакции с переносом: сбой `ATTACH` (подставная ошибка) — нет ни переноса,
  ни записи.
- Задача: два месяца → два кадра `storage.archiveProgress`, итог `done`; второй `start` во время первого —
  `storage.archiveBusy`; сбой на втором месяце — `failed`, первый перенесён.
- Автоархив: срок 3 месяца, 03:00 → перенесены месяцы старше; 14:00 → нет; `null` → нет; смена срока → запуск
  сразу.
- Права: `POST` с `system.view` — 403, с `system.storage` — 202, суперадмин — 202; `GET /events-archive/state` без
  сессии — 401, с любой сессией — 200.
- Приём событий во время переноса (шаг 234, п. 4) — зелёный.
- Покрытие не ниже порога.
