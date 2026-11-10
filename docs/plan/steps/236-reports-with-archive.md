# Шаг 236. Отчёты с архивными событиями

**Этап:** вне плана — хранение и архив ([ADR-0047](../../adr/0047-storage-retention-and-events-archive.md)) ·
**Зависит от:** 234 (таблица и граница; перенос в тестах — хелпером шага 234) · **Тип:** серверный

## Цель

Отчёт с периодом можно построить вместе с архивом (`archive=1`). Без галочки отчёт, чей период задевает архив,
предупреждает, что архивные события в него не вошли. Неполный табель молча не выдаётся. Отчёт за свежий период с
галочкой не читает ни одной архивной партиции.

Прочитай: ADR-0047, п. 16–17 и «Следствия» (часовой пояс); [reports.md](../../modules/reports.md) — «Параметры»,
«Лимиты»; `reports.service.ts` (транзакция чтения, `statement_timeout`, подзаголовок); `report-definition.ts`
(`ReportContext`); все файлы `reports/sql/` и `attendance/attendance-loader.ts`. Найди **каждое** место, где SQL
отчётов читает `events`: `grep -rn "FROM events\|JOIN events" packages/server/src/modules/reports`.

## 1. Источник строк

`modules/events/events-source.sql.ts`:

- `EVENT_COLUMNS` — список колонок `events` (snake_case), одна константа;
- `eventsSourceSql(includeArchive: boolean): Prisma.Sql` — `events` или
  `(SELECT <EVENT_COLUMNS> FROM events UNION ALL SELECT <EVENT_COLUMNS> FROM events_archive)`. Псевдоним (`e`)
  ставит вызывающий, как сейчас.

`effectivePassagesSql`, `presenceSql`, `terminalEventsSql` и загрузчик табеля принимают источник параметром
(`scope.source` или аргумент), а не пишут `FROM events`. Условие периода остаётся прямо на `e.occurred_at` —
комментарий «иначе Postgres читает все партиции» сохранить.

## 2. Параметр и каталог

- `reportQuerySchema`: `archive` — `'1' | '0'`, по умолчанию `'0'` → `includeArchive: boolean`.
- `REPORT_CATALOG[тип].archivable: boolean` — `true` у отчётов с периодом в прошлом: `passages`, `timesheet`,
  `timesheetDays`, `lateness`, `violations`, `departmentAttendance`; `false` у `presence`, `evacuation`,
  `notArrived`. `archive=1` у неархивного — 400 с `fieldErrors.archive` (сообщение схемы).
- `ReportContext`: `includeArchive`, `eventsSource` (готовый `Prisma.Sql`), `archiveBoundary: Date | null`.

## 3. Каркас — `ReportsService`

- Тайм-ауты: без архива — как сейчас (30 с / 35 с); с архивом — `statement_timeout = '120s'`, `timeout: 125_000`.
  Числа — константы рядом с текущими, с комментарием «ADR-0047, п. 17». Лимитер тот же.
- `archiveBoundary` берётся из `EventsArchiveState.boundary()` **до** транзакции.
- **Предупреждение:** отчёт `archivable`, `includeArchive = false`, граница не `null`, начало периода (UTC-момент)
  `< boundary` → в `notes` (тон `warning`) `REPORT_MESSAGES.archiveNotIncluded(boundaryText)`. `boundaryText` —
  «01.03.2023», а если граница в поясе сервера не полночь — «01.03.2023 03:00» (`formatDateTime` из отчётов).
  Текст: «События до 01.03.2023 в архиве и в отчёт не вошли. Чтобы учесть их, отметьте «+ архивные события».»
  У примечания — машинно-читаемый `kind: 'archiveNotIncluded'` (добавь необязательное поле `kind` в тип
  примечания `ReportResult`): по нему экран шага 239 ставит рядом кнопку «Показать с архивом». PDF поле не читает.
- **С галочкой:** в подзаголовок — строка `REPORT_MESSAGES.subtitleWithArchive` («Включая архивные события»).
  Она попадает и в PDF, и в документ (шаг 143), потому что подзаголовок общий.
- `reports.timeout` с архивом — тот же код, но `params.archive: true`: текст подскажет сузить период.

## 4. Сохранённые отчёты и рассылки

- Миграция: `report_presets.include_archive BOOLEAN NOT NULL DEFAULT false`. Prisma, `saveReportPresetSchema`,
  `presetToReportQuery` — поле `includeArchive`. Аудит изменения набора — как у остальных полей.
- Рассылка по расписанию (`ReportDelivery`) строит отчёт из набора — галочка учитывается сама через
  `presetToReportQuery`. Проверь это тестом, кода сверх этого не нужно.

## 5. Документы

[reports.md](../../modules/reports.md): параметр `archive`, `archivable`, тайм-ауты, предупреждение, источник
`eventsSourceSql` («SQL отчётов не пишет `FROM events` сам»). [shared.md](../../modules/shared.md) — поле каталога.

## Тесты

Данные: изолированная база, проходы в 4 месяцах, два старших — в архиве (хелпер шага 234).

- Именованный тест «отчёт с архивом видит архивные проходы»: `passages` за архивный месяц с `archive=1` — строки
  есть, без — пусто и предупреждение в `notes`.
- Именованный тест «табель без галочки на границе архива предупреждает»: `timesheet` за первый месяц после границы
  в поясе восточнее UTC (`REPORT_TIME_ZONE` = `Europe/Moscow`) — предупреждение с временем «03:00».
- Именованный тест «свежий период с галочкой не читает архив»: `EXPLAIN (FORMAT JSON)` запроса
  `effectivePassagesSql` с `eventsSourceSql(true)` за свежий месяц — в плане нет ни одной партиции
  `events_archive` (обход дерева плана по `Relation Name`). То же для `terminalEventsSql`.
- Каждый `archivable` отчёт с `archive=1` за архивный месяц не падает и даёт те же строки, что тот же отчёт до
  переноса месяца (снять результат до переноса, перенести, сравнить `sections`).
- `archive=1` у `presence` — 400.
- Подзаголовок PDF с галочкой содержит строку архива (через `ReportsService.document`).
- Набор с `includeArchive` → `presetToReportQuery` → `archive=1`; рассылка набора строит отчёт с архивом.
- `EVENT_COLUMNS` совпадает с колонками `events` из `information_schema` (иначе `UNION ALL` разойдётся молча).
- Покрытие не ниже порога.
