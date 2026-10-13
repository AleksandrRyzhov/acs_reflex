# Отчёты: reports

`packages/server/src/modules/reports/` · Решения — [ADR-0029](../adr/0029-reports-result-and-effective-passages.md),
план — [stage4-reports.md](../plan/stage4-reports.md). Каркас и первый отчёт — шаг 141; PDF — шаг 142, экран — 144.

## Структура

```
modules/reports/
  reports.module.ts            DepartmentsModule, DevicesModule, TerritoriesModule; PersonasRepository — провайдером
  reports.controller.ts        маршрут на отчёт: GET /reports/passages → service.run('passages', query)
  reports.service.ts           период, проверка длины, раскрытие подразделений, лимитер, транзакция чтения, подзаголовок
  report-definition.ts         ReportDefinition, ReportContext, DI-токены REPORT_TIME_ZONE и REPORT_ROW_LIMIT
  report-limiter.ts            семафор 1 + очередь 2 → reports.busy
  definitions/passages.report.ts
  sql/effective-passages.sql.ts
```

shared: `reports/catalog.ts` (`REPORT_CATALOG`), `reports/result.ts` (`ReportResult`), `reports/params.ts`
(`reportQuerySchema`), `reports/period.ts` (`resolveReportPeriod`), `time/zoned.ts`, тексты — `messages/reports.ts`
(`REPORT_MESSAGES`).

## API

| Маршрут | Право | Ответ |
|---|---|---|
| `GET /api/reports/passages` | `reports.view` | `ReportResult` — «Проходы за период» |

Маршрут на отчёт, а не `GET /reports/:type`: у каждого свой `@RequirePermissions(REPORT_CATALOG.x.permission)`, и
матричный тест прав видит каждый отчёт. `GET` — отчёт открывается в ограниченном режиме лицензии
([ADR-0027](../adr/0027-license-restricted-mode-and-setup-code.md)), ссылку можно переслать.

**Параметры** (`reportQuerySchema`, общие для всех отчётов, query-строка):

| Параметр | Значение |
|---|---|
| `period` | `today` (по умолчанию), `yesterday`, `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`, `custom` |
| `from`, `to` | `ГГГГ-ММ-ДД`, включительно; обязательны при `custom` (иначе 400 с `fieldErrors.from`/`to`), `from ≤ to` |
| `departments` | id через запятую, ≤ 100; с вложенными, пока `includeNested` не `0` |
| `includeNested` | `1` (по умолчанию) / `0` |
| `personas`, `devices` | id через запятую, ≤ 100 |
| `territories` | номера зон через запятую, ≤ 100; зона — откуда **или** куда |

Период — в часовом поясе сервера (`Intl…resolvedOptions().timeZone`, токен `REPORT_TIME_ZONE`). Неделя — с
понедельника; «эта неделя» и «этот месяц» — по сегодня включительно. Границы — `[полночь from, полночь после to)`
через `zonedDayStart` (смещение берётся на нужный момент: переход на летнее время учтён).

**Ошибки:** `reports.periodTooLong` (400, `fieldErrors.period`) — период длиннее `maxPeriodDays` отчёта (проверка до
транзакции); `reports.busy` (503) — очередь занята; `reports.timeout` (503) — Postgres отменил запрос (`57014`,
`isQueryCanceled`); `reports.tooLarge` (422) — заведён для PDF (шаг 142).

## Лимиты (ADR-0029, п. 5)

- **Лимитер** `ReportLimiter`: одновременно 1 отчёт, ждут ещё 2, следующий — сразу `reports.busy`. Семафор — из
  `devices/runtime/semaphore.ts` как есть.
- **Транзакция чтения:** `prisma.$transaction(…, { timeout: 35 000, maxWait: 5 000 })`, первые запросы —
  `SET TRANSACTION READ ONLY` и `SET LOCAL statement_timeout = '30s'`. Аудита нет — прямой `$transaction`, не
  `withDomainEvents`.
- **Строк на экран** — `REPORT_SCREEN_ROW_LIMIT` (10 000, токен `REPORT_ROW_LIMIT`). Отчёт берёт `LIMIT rowLimit + 1`:
  лишняя строка — `truncated: true` и примечание «сузьте период или область»; показатели тогда считаются отдельным
  агрегатом по всему периоду.
- Кэша результатов на сервере нет (п. 7).

## Результат — `ReportResult`

Содержимое, а не вёрстка: заголовок, `subtitle` (период и область), `period`, `generatedAt`, `orientation`, `kpis`,
`sections` (пока только `table`: колонки с видом значения и относительной шириной `weight`, строки
`data | group | total` из ячеек `{ text, sort?, tone?, hint?, link? }`), `notes`, `truncated`, `rowCount`. Текст ячейки
готовит сервер (дата и время — `ДД.ММ.ГГГГ ЧЧ:ММ:СС` в поясе сервера) — экран, PDF и Telegram показывают одно и то же.
Все тексты — из `REPORT_MESSAGES`; русских строк в `modules/reports` нет (проверка кириллицы в CLAUDE.md охватывает
модуль).

Подзаголовок строит каркас и передаёт в `ReportContext.subtitle`: строка периода и по строке на заданный фильтр
(имена в порядке запроса, первые 5 и «и ещё N»; сотрудники и зоны — включая удалённых и скрытых).

## «Проходы за период» — `passages`

`effectivePassagesSql(scope)` + `ORDER BY occurred_at, id`, период до 93 дней, альбомная ориентация.

| Колонка | Вес | Содержимое |
|---|---|---|
| Дата и время | 2 | ссылка `journal` на сотрудника и ±1 мин от прохода |
| Сотрудник | 3 | ФИО включая удалённых (пометка «(удалён)», тон `muted`); ссылка на карточку |
| Подразделение | 3 | на момент прохода: текущее имя или снимок в строке, как в журнале |
| Дверь | 2 | текущее имя или снимок |
| Направление | 3 | «Снаружи → Офис», скрытая зона — «(скрыта)»; нет — «—» |
| Итог | 2 | `confirmed` → «Прошёл, дверь открыта» (`success`), иначе «—» |

Показатели: проходов, сотрудников, дверей. Примечания: есть строки без направления; `truncated`.

## Как добавить отчёт

1. `REPORT_CATALOG` (`shared/src/reports/catalog.ts`): группа, право, поля формы, `maxPeriodDays`, ориентация.
2. `REPORT_MESSAGES` (`shared/src/messages/reports.ts`): название, описание, колонки, показатели, примечания.
3. Определение `definitions/<отчёт>.report.ts` — `@Injectable`, `implements ReportDefinition<'<отчёт>'>`; провайдер в
   `ReportsModule` и строка в реестре `ReportsService.definitions` (без неё — ошибка компиляции).
4. Маршрут в `ReportsController` с `@RequirePermissions(REPORT_CATALOG.<отчёт>.permission)`.
5. Тесты `reports.<отчёт>.e2e.spec.ts` (`createE2eApp`, `REPORT_TIME_ZONE` = `Europe/Moscow`): право, строки,
   длина периода.

Проходы — только через `effectivePassagesSql` (ниже).

## Состоявшийся проход

`effectivePassagesSql(scope)` — `modules/reports/sql/effective-passages.sql.ts` (шаг 140). Единственный ответ на
вопрос «какие проходы сотрудников состоялись за период»: на нём стоят присутствие, табель, опоздания, нарушения и
Telegram. Чистая функция без DI, возвращает подзапрос (`Prisma.Sql`) для своего `WITH`/`FROM` вызывающего — по
образцу `effectiveGrantsSql` ([ADR-0026](../adr/0026-access-by-zones.md), п. 4). Не VIEW и не функция БД: тестовая
схема их не копирует.

**Правило** ([ADR-0029](../adr/0029-reports-result-and-effective-passages.md), п. 3). Проход состоялся, если строка
журнала:

1. событие терминала — `type IS NULL` (записи аудита о том же сотруднике не попадают);
2. с сотрудником — `persona_id IS NOT NULL`, включая мягко удалённых (это история). Неизвестное лицо и кнопка выхода
   (`0x5/0x17`) человека не знают — не проходы;
3. с кодом категории «доступ разрешён» — `PASSAGE_CODES` из `shared/src/events/access-catalog.ts`; отказ, тревога,
   дверь — не проходы;
4. без итога датчика `abandoned` в `passage_outcomes` ([ADR-0024](../adr/0024-passage-confirmation-door-sensor.md),
   п. 4). Строка без итога — устройство «по предъявлению», доступ ждёт решения датчика или старше 7 дней без решения
   (ADR-0024, п. 6) — **считается состоявшейся**: иначе табло «кто на объекте» мигало бы.

**Область** — `PassageScope`:

| Поле | Условие |
|---|---|
| `from`, `to` | `[from, to)` прямо на `e.occurred_at` (иначе Postgres читает все партиции); UTC-моменты, границы дня считает вызывающий в поясе сервера |
| `personaIds` | `e.persona_id` |
| `departmentIds` | `e.department_id` — подразделение **на момент прохода**; поддеревья раскрывает вызывающий (`DepartmentsRepository.findSubtreeIdsMany`) |
| `territoryIds` | зона откуда **или** куда (`from_territory_id`, `to_territory_id`) |
| `deviceIds` | `e.device_id` |

`undefined` — без ограничения, пустой список `[]` — «ничего не подходит» (`FALSE`): отчёт по подразделению без
сотрудников обязан быть пустым, а не «по всем». Сортировки внутри нет — её задаёт вызывающий.

**Колонки:** `occurred_at`, `id`, `device_id`, `serial_no`, `persona_id`, `department_id`, `from_territory_id`,
`to_territory_id`, `major`, `minor`, `outcome` (`'confirmed'` или `NULL` — без итога), снимки имён `persona_name_snapshot`,
`department_name_snapshot`, `device_name_snapshot` (шаг 141 — имя, когда записи уже нет).

**Запрет.** Свой `WHERE major = … AND minor = …` (или `IN (PASSAGE_CODES)`) и свой `JOIN passage_outcomes` в отчёте —
ошибка ревью. Старые фильтры по кодам — приём событий (`devices/passages/passage-outcomes.repository.ts`) и
фотоконтроль — отчётами не являются и остаются как есть.

Индексы: период — по ключу партиций, сотрудник — частичный `(persona_id, occurred_at DESC, id DESC)`
([ADR-0023](../adr/0023-unified-events-journal.md)); миграций фрагмент не требует.

Тесты — `effective-passages.integration.spec.ts` рядом (своя схема, строки журнала — `prisma.event.createMany`).
