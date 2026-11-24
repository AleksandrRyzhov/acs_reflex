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
| **Архив журнала** `events_archive` | БД, та же структура, месяцы раньше границы ([ADR-0047](../adr/0047-storage-retention-and-events-archive.md)) | перенос месяца; `DeviceEvents` — только `INSERT` поздних событий | отчёты и журнал с галочкой «+ архивные события» |
| **Доменные события** (`DomainEventMap`) | память процесса | `withDomainEvents` после коммита; `DeviceEvents` и `PassageConfirmations` — после своей записи | подписчики: сброс кэшей прав/сессий, `SyncTrigger`, `NotificationRouter`, `SystemNotifications` |
| **SSE** | `event_outbox` (минуты) / транзитные — нигде | `AuditWriter` (outbox), `TransientEventsPublisher` | браузер → `invalidateQueries` |

## audit — `AuditWriter`

- `write(tx, {type, actor, context?, target?, params?, affectedCount?})` — **только** с `TransactionClient`; `context` — IP и User-Agent запроса.
- Пишет строку `events` (снимки имён, `summary` по шаблону из каталога) и строку `event_outbox`.
- Собирает `AuditCommittedEntry` (ids затронутых сущностей и `eventKey: { occurredAt, id }` — ключ самой
  строки `events`) в `WeakMap` по `tx` → `withDomainEvents` эмитит `audit.committed`. По `eventKey` рассылка читает
  готовый `summary` (блокировка входа); `SyncTrigger` поле игнорирует.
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

`DomainEventMap`: `user.permissionsChanged`, `user.deactivated`, `user.deleted`, `audit.committed`,
`journal.committed` (строки терминала, которые `DeviceEvents.commit` только что записал: id, вид события, направление,
ключ кадра — без имён и без кода производителя) и `passage.decided` (итоги датчика двери, записанные `PassageConfirmations`). Оба эмитятся **после**
успешной записи, не внутри транзакции: откат страницы не рождает сообщений. Подписчик обоих — маршрутизатор рассылок
([notifications](notifications/router.md#маршрутизатор-событий)). Ещё — `doors.allCommanded` (команда «все двери»
разослана: команда, оператор, сколько дверей приняли и отказали; эмитит `DeviceControlService.doorAll`, кроме «открыть на
миг») и `device.connectionChanged` (устройство вошло в `online` или вышло из него; эмитит `DeviceConnections` рядом с
транзитным `device.statusChanged`, только переходы). Подписчик — системные триггеры рассылок
([notifications](notifications/rules.md#системные-триггеры)). Новое событие добавляется только вместе с подписчиком.

## events — партиции

`EventsPartitionService`: при старте и раз в сутки создаёт месячные партиции `events_YYYY_MM` (UTC) с запасом
вперёд на 2 месяца; раз в минуту `checkCoverage` сверяет запас в памяти (без запроса к БД) и обслуживает сразу, если
наступил новый месяц или часы сервера прыгнули в месяц без партиции (вперёд — Pi без RTC после NTP, назад — ручная
правка времени); `ensurePartitionsFor(dates)` — до вставки событий терминала с «далёким» временем. Пока партиции нет,
запись отказывает с `common.journalUnavailable` (503), а не «внутренней ошибкой». Хранение бессрочное, партиции не
удаляются.

Архив ([ADR-0047](../adr/0047-storage-retention-and-events-archive.md), п. 7–13):

- Сервис ведёт **две** родительские таблицы — `events` и `events_archive` (белый список `JOURNAL_TABLES`,
  `events-partitions.catalog.ts`). Имена партиций общие (`events_ГГГГ_ММ`): месяц меняет родителя без переименования.
- Новая партиция создаётся сразу с CHECK `"<имя>_bounds"` (границы месяца) одной командой.
  `ensureBoundsConstraint(partition)` добавляет его старой партиции (`NOT VALID`, затем `VALIDATE`, вне очереди DDL;
  повтор ничего не делает) — её зовёт перенос месяца перед `ATTACH`.
- **Перенос месяца** — `EventsArchiveMover` (`events-archive-mover.ts`): `DETACH` от одной таблицы и `ATTACH`
  к другой в одной транзакции `withDomainEvents` с `lock_timeout` и аудитом, через публичную очередь DDL
  `EventsPartitionService.serialized`; затем `EventsArchiveState.refresh()`. Аудит — `journal.monthArchived` /
  `journal.monthRestored` («Месяц март 2023 перенесён в архив», `system.view`; автоархив — без оператора). Задача и
  автоархив — [storage](storage.md#архив-журнала).
- **Граница** — `EventsArchiveState` (`events-archive-state.ts`): `boundary()` из памяти — наибольшая верхняя граница
  партиций архива, `null` — архив пуст; `refresh()` — перечитать каталог (при старте; `ensurePartitionsFor` обновляет
  её тем же чтением каталога); `tableFor(occurredAt)` — раньше границы → `events_archive`, ровно граница → `events`.
- `ensurePartitionsFor` создаёт месяц раньше границы в архиве; запас вперёд (`maintain`) — всегда в `events`.
  `oldestPartitionStart` — по обеим таблицам: поздние события архивного месяца не «неправдоподобны».
- Тесты переносят месяц голым SQL — `testing/events-archive.ts` (`moveMonthToArchiveForTest`).

## journal — чтение единого журнала

`JournalService.getPage(query, permissions)`: лента `ORDER BY occurred_at DESC, id DESC` (keyset-курсор), фильтры
по периоду, типам аудита и категориям и важности событий терминала (условие `kind IN (…)` — виды каталога, подходящие
под фильтр, [ADR-0049](../adr/0049-own-event-kinds.md); неизвестный код — в своей категории), сотрудникам, устройствам, подразделениям (с поддеревьями), авторам,
поиску. Видимые типы пересекаются с правами оператора. Имена разрешаются при чтении одним запросом на вид (текущие
или снимок). Параметр `after` — живой хвост ленты. Название, категория и важность строки терминала — из
`EVENT_KINDS` по виду строки; `code` — код производителя для подсказки (`rawEventCode`, единственное место вне
драйвера, где читаются `major`/`minor`).

Направление ([ADR-0025](../adr/0025-territories-and-door-placement.md), п. 8): строка терминала отдаёт
`movement: { from: TerritoryRef | null, to: TerritoryRef | null } | null` — `null` у стороны значит «снаружи»,
`movement: null` — направления нет. Имена зон — текущие, скрытая зона — `deleted: true`; одним запросом на страницу
(`TerritoriesRepository.findNamesByIdsIncludingDeleted`). Номер, которого нет в таблице, — `#<номер>`, `deleted: true`.
Фильтр `territories` (номера через запятую) — строки терминала, где зона — откуда или куда; записи аудита при нём не
выводятся (у них нет «где»). Индекса по зонам нет: запрос ограничен периодом и идёт обратным проходом по PK
(замер — `journal-territory.load.spec.ts`).

**Лента с архивом** ([ADR-0047](../adr/0047-storage-retention-and-events-archive.md), п. 18). Параметр
`archive` — `1 | 0`, по умолчанию `0`. Ответ всегда содержит `archive: { boundary: 'ГГГГ-ММ-01' | null, skipped }`:
`boundary` — первый месяц не в архиве (`EventsArchiveState`), `skipped` — граница есть, `archive=0`, а начало периода
раньше границы (клиент пишет «Более ранние события — в архиве»). Порядок — **оперативные → архив**: с `archive=1` и
периодом до границы страница сначала читается из `events` (`take: 51`); если строк ≤ 50, остаток добирается из
`events_archive` тем же фильтром и курсором (`take: 51 − уже`). Архив строго старше границы, поэтому склейка уже в
порядке `(occurred_at, id)` и сортировки не требует. Курсор раньше границы (страницы после перехода) — `events` не
читается вовсе. `JournalRepository.findPage(db, filter, table = 'events', take)` строит одно условие
(`journalWhere`) для обеих таблиц — структура та же (п. 7), строки архива — `Event`. С `after` (живой хвост)
`archive` не действует и `skipped = false`. Строки архива проходят тот же `toEntries`: имена, кадр по ключу события
(маршрут `…/photo` от таблицы не зависит; кадра обычно нет — срок 90 дней, `photoExpired`), итог прохода, снимок
звонящего, права по `requiredPermission` типа. Свежие тревоги двери (`door-alarms`) и последние события в карточке
сотрудника архив не читают.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/events` | `journal.view` | `journalQuerySchema` | `JournalPage` (записи `kind: 'audit' \| 'access'`) |
| `GET /api/events/passage-outcomes` | `journal.view` | — | `PassageOutcomeMark[]` за 10 мин (≤ 500) |
| `GET /api/events/door-alarms` | `journal.view` | — | `AccessJournalEntry[]` свежих тревог двери (≤ 20) |
| `GET /api/events/:deviceId/:serialNo/:time/photo` | `journal.view` | `journalPhotoParamsSchema` | JPEG кадра прохода |

## sse — поток

| Компонент | Роль |
|---|---|
| `SseController` `GET /api/sse` | `@SessionOnly` (без права: события фильтруются по правам внутри потока), регистрирует соединение с эффективными правами, догон по `Last-Event-ID` (или `?lastEventId=`). Отзыв прав или сессии, пока подключение читало права и догон, ловится счётчиком отзывов хаба — всё перечитывается до регистрации; смена прав — без разрыва: `SseConnectionKeeper` закрывает фильтр потоков оператора (`suspendUser`), читает новые права и ставит их на место (`applyPermissions`) с личным кадром `sse.permissionsChanged` — вкладка перечитывает права и данные |
| `SseHub` | Реестр соединений (≤ 10 на пользователя, ≤ 100 всего), `broadcast` с фильтром по правам. `sendTransientToUsers` — тот же кадр только перечисленным пользователям, без фильтра по праву: адресата уже выбрал вызов. Видимые типы — `Set` при регистрации; кадр кодируется в `Buffer` один раз на всех; соединение с неотправленным > `SSE_MAX_BUFFERED_BYTES` (1 МиБ) закрывается — браузер вернётся с `Last-Event-ID` |
| `SseConnectionKeeper` | Один таймер на все потоки: heartbeat (один буфер) и поток не переживает сессию: отзыв (`SessionCacheService.onRevoked` — выход, «закрыть сессию», смена пароля, отключение и удаление) закрывает потоки сессии сразу, истёкшие по сроку — тик раз в интервал heartbeat |
| `OutboxDispatcher` | Опрос `event_outbox` 500 мс + `poke()`; `replay` ≤ 500, иначе `sse.resyncRequired`; очистка outbox раз в минуту, граница — `event_outbox_cursor`. Пропуски id за курсором (транзакция закоммичена позже соседней с бо́льшим id) ждёт до 90 с и рассылает с опозданием в обход `minBroadcastId`; догон включает такие записи и при id ≤ `Last-Event-ID` |
| `TransientEventsPublisher` | Транзитные кадры без БД, троттлинг по ключу (последний сигнал в окне обязательно доходит) |

Транзитные типы: `device.statusChanged`, `device.syncProgress`, `journal.appended`, `journal.doorAlarm`, `photoControl.doorAlarm`,
`journal.passageDecided`, `photoControl.passage`, `intercom.talkChanged` (ключ — устройство, право
`intercom.use`), `intercom.callForMe` (ключ — вызов; начало звонка без троттлинга, дальше —
`TransientEventsPublisher`). `callForMe` не рассылается всем: только `sendTransientToUsers` адресатам снимка.
`storage.archiveProgress` (право `system.view`, ключ один — задача одна): ход переноса журнала в архив,
кадр `{ ids: {}, progress: { done, total, month } }` после каждого месяца.
`reportDelivery.ran` (право `notifications.view`, ключ один на все рассылки): плановый запуск рассылки отчёта записал
итог — экран рассылок перечитывает список.
Служебные (одному соединению): `sse.heartbeat` (25 с),
`sse.resyncRequired`, `sse.permissionsChanged` (права оператора сменились — вкладка перечитывает права и данные).

Кадр — тип и `SseFrameData` (`shared/src/events/sse-frame.ts`, ADR-0036): `ids` сущностей, у записи аудита
от оператора — `actor` `{ id, name }` и `summary` (строка журнала, ≤ 300 символов), у кадра догона — `replayed: true`.
Транзитные — `{ ids: { deviceId } }`, у `intercom.callForMe` — `{ ids: { callId } }` (`callId` в кадре есть, колонки журнала нет). Обычный кадр уходит только соединениям с
`requiredPermission`. `callForMe` — исключение: право соединения не смотрится, список пользователей задаёт вызов. Адрес и user-agent в кадр не попадают. Данные экрана клиент перечитывает сам
(`SSE_INVALIDATION_MAP`), из кадра — только решение об уведомлении.

**Клиент** (`SseProvider`): ключи кадров копятся 100 мс (`InvalidationBatcher`) и уходят одним
`invalidateQueries` с предикатом; свёрнутая вкладка ничего не перечитывает до возврата, кроме
`URGENT_INVALIDATION_KEYS` (свежие тревоги и мои вызовы домофона `intercom.calls`: звонок и уведомление в свёрнутой вкладке). Подписка на кадры — `useSseFrames(listener)`, без перерисовок.
Поток один на браузер (`shared-stream.ts`): ведущая вкладка (Web Locks, замок `rx-sse:<userId>`) держит
`EventSource` и пересылает кадры, статус и heartbeat остальным через `BroadcastChannel`; закрылась — замок берёт
следующая и подключается с `?lastEventId=<последний id>` (сервер принимает id и параметром, заголовок важнее). Без
Web Locks или `BroadcastChannel` — свой поток у каждой вкладки.

**Уведомления по вкладке**: `LiveNotices` в корневом макете — правило `liveNoticeFor` (кадр живой, есть
оператор и это не я, раздел события = раздел вкладки), разделы — `LIVE_SECTIONS` в `shared`, раздел вкладки — поле
`section` пункта меню. Пачка за 1 с — одно уведомление. Тревоги двери — только на «Журнале» и «Устройствах»
(`DoorAlarmNotifier`), на «Фотоконтроле» — красная рамка окна (`GET /photo-control/door-alarms` под
`photoControl.view`, сигнал `photoControl.doorAlarm`); отказы фото — только в «Сотрудниках». Звук тревоги
выключен по умолчанию, выключатель — на вкладках тревог внизу бокового меню (на телефоне — в шапке).

Второй поток — мониторинг сервера `GET /api/system/metrics/stream` (модуль `system`, право `system.view`,
[ADR-0028](../adr/0028-system-metrics-stream.md)): кадры с самими показаниями раз в 2 с, открыт только на вкладке
«Мониторинг», снимки идут, пока есть зритель. К общему потоку отношения не имеет.
