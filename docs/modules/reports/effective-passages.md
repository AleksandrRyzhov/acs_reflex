# Модуль reports — состоявшийся проход и события терминала (SQL)

Часть документа модуля, оглавление — [reports.md](../reports.md).

## Состоявшийся проход

`effectivePassagesSql(scope)` — `modules/reports/sql/effective-passages.sql.ts`. Единственный ответ на
вопрос «какие проходы сотрудников состоялись за период»: на нём стоят присутствие, табель, опоздания, нарушения и
Telegram. Чистая функция без DI, возвращает подзапрос (`Prisma.Sql`) для своего `WITH`/`FROM` вызывающего — по
образцу `effectiveGrantsSql` ([ADR-0026](../../adr/0026-access-by-zones.md), п. 4). Не VIEW и не функция БД: тестовая
схема их не копирует.

**Правило** ([ADR-0029](../../adr/0029-reports-result-and-effective-passages.md), п. 3). Проход состоялся, если строка
журнала:

1. событие терминала — `type IS NULL` (записи аудита о том же сотруднике не попадают);
2. с сотрудником — `persona_id IS NOT NULL`, включая мягко удалённых (это история). Неизвестное лицо и кнопка выхода
   (`button.exitPressed`) человека не знают — не проходы;
3. с видом категории «доступ разрешён» — `e.kind IN (PASSAGE_EVENT_KINDS)` (`shared/src/events/kinds.ts`,
   [ADR-0049](../../adr/0049-own-event-kinds.md)); отказ, тревога, дверь — не проходы;
4. без итога датчика `abandoned` в `passage_outcomes` ([ADR-0024](../../adr/0024-passage-confirmation-door-sensor.md),
   п. 4). Строка без итога — устройство «по предъявлению», доступ ждёт решения датчика или старше 7 дней без решения
   (ADR-0024, п. 6) — **считается состоявшейся**: иначе табло «кто на объекте» мигало бы.

**Область** — `PassageScope`:

| Поле | Условие |
|---|---|
| `source` | обязательный источник строк — `eventsSourceSql(includeArchive)` (`modules/events/events-source.sql.ts`): `events` или `(SELECT <EVENT_COLUMNS> FROM events UNION ALL SELECT … FROM events_archive)`. **SQL отчётов не пишет `FROM events` сам** — источник берёт из `ReportContext` (`scope.source`, у табеля — `AttendanceLoadParams.source`). Присутствие («сейчас», 14 дней) — всегда `eventsSourceSql(false)` |
| `from`, `to` | `[from, to)` прямо на `e.occurred_at` (иначе Postgres читает все партиции); UTC-моменты, границы дня считает вызывающий в поясе сервера. С архивом условие Postgres переносит в обе ветви `UNION ALL`: свежий период не трогает ни одной архивной партиции (тест по `EXPLAIN` в `reports.archive.e2e.spec.ts`) |
| `personaIds` | `e.persona_id` |
| `departmentIds` | `e.department_id` — подразделение **на момент прохода**; поддеревья раскрывает вызывающий (`DepartmentsRepository.findSubtreeIdsMany`) |
| `territoryIds` | зона откуда **или** куда (`from_territory_id`, `to_territory_id`) |
| `deviceIds` | `e.device_id` |

`undefined` — без ограничения, пустой список `[]` — «ничего не подходит» (`FALSE`): отчёт по подразделению без
сотрудников обязан быть пустым, а не «по всем». Сортировки внутри нет — её задаёт вызывающий.

**Колонки:** `occurred_at`, `id`, `device_id`, `serial_no`, `persona_id`, `department_id`, `from_territory_id`,
`to_territory_id`, `kind`, `outcome` (`'confirmed'` или `NULL` — без итога), снимки имён `persona_name_snapshot`,
`department_name_snapshot`, `device_name_snapshot` (имя, когда записи уже нет).

**Запрет.** Свой `WHERE kind IN (…проходы…)` и свой `JOIN passage_outcomes` в отчёте — ошибка ревью. Коды
производителя (`major`/`minor`) отчёты не читают вовсе — это ловит тест-сторож `events/vendor-codes-boundary.spec.ts`.
Фильтры по видам в сопоставлении с датчиком двери (`devices/passages/passage-outcomes.repository.ts`) и
фотоконтроле отчётами не являются.

Индексы: период — по ключу партиций, сотрудник — частичный `(persona_id, occurred_at DESC, id DESC)`
([ADR-0023](../../adr/0023-unified-events-journal.md)); индекса по `kind` нет — условие по виду читается внутри периода
(как прежнее условие по коду), замеры `test:load` это подтверждают.

**События терминала по категории** — `terminalEventsSql(scope, categories)` (`sql/terminal-events.sql.ts`): строки
терминала (`type IS NULL`) с видами выбранных категорий (список видов строится из `EVENT_KINDS` при загрузке модуля;
неизвестный код — `*.unknown` — не попадает), та же `PassageScope`, **без** условия на сотрудника. Категория `passage` в тип не
входит (`TerminalEventCategory`) — проходы только через `effectivePassagesSql`. Колонки — как у проходов (с `kind`) без `outcome`,
плюс `card_no`, `employee_no`, `device_user_name`. Тесты — `terminal-events.integration.spec.ts`.

Тесты — `effective-passages.integration.spec.ts` рядом (своя база, строки журнала — `prisma.event.createMany`).
