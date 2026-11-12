# Модуль reports — каркас, API и лимиты

Часть документа модуля, оглавление — [reports.md](../reports.md).

## Структура

```
modules/reports/
  reports.module.ts            DepartmentsModule, DevicesModule, TerritoriesModule, WorkTimeModule; PersonasRepository — провайдером
  reports.controller.ts        маршрут на отчёт: GET /reports/passages → service.run('passages', query); POST …/pdf — документ
  reports.service.ts           период, проверка длины, раскрытие подразделений, лимитер, транзакция чтения, подзаголовок; document()
  report-definition.ts         ReportDefinition, ReportContext, DI-токены REPORT_TIME_ZONE, REPORT_CLOCK, REPORT_ROW_LIMIT, REPORT_PDF_ROW_LIMIT
  report-limiter.ts            семафор 1 + очередь 2 → reports.busy
  definitions/passages.report.ts
  definitions/presence.report.ts      «Кто на объекте»
  definitions/evacuation.report.ts    «Эвакуационный список»
  definitions/timesheet.report.ts     «Табель» — месяц сеткой; loadCalendar — праздники периода
  definitions/timesheet-days.report.ts «Табель по дням»
  definitions/lateness.report.ts     «Опоздания и ранние уходы»
  definitions/not-arrived.report.ts  «Не пришли сегодня»
  definitions/violations.report.ts   «Нарушения»
  definitions/department-attendance.report.ts «Посещаемость подразделений»
  attendance/attendance-loader.ts     AttendanceLoader: сотрудники, смены, отсутствия, проходы → computeAttendance
  attendance/attendance-cells.ts      ячейка дня, подсказки, отметки, показатели и примечания табелей
  presence/presence.service.ts        снимок «кто где»: табло, плашка главной, read() для отчётов
  presence/presence.controller.ts     GET /presence, GET /presence/summary
  presence/presence-groups.ts         люди по зонам, примечания — общее для двух отчётов
  sql/effective-passages.sql.ts
  sql/presence.sql.ts                 presenceSql, PRESENCE_LOOKBACK_DAYS
  sql/terminal-events.sql.ts          terminalEventsSql — отказы, двери, тревоги по категории каталога
  pdf/pdf-layout.ts            чистая раскладка: ширины колонок, перенос, страницы, график (без pdf-lib)
  pdf/report-pdf-renderer.ts   ReportResult → PDF: ReportPdfRenderer, PageDrawer
  pdf/pdf-fonts.ts             байты шрифтов (кэш), plainFontkit — fontkit без shaping
  pdf/pdf-text.ts              PdfText: куски строки по шрифтам (запасной для «→»), ширина
  pdf/qr.ts                    QR_FACTORY: текст → матрица QR (qrcode-generator, уровень M)
  documents/report-documents.service.ts     выгрузка: номер, QR, PDF, SHA-256, подпись, INSERT + аудит; проверка
  documents/report-documents.repository.ts  report_documents: только create и чтение
  documents/report-signer.ts   Ed25519, ключ HKDF из PIN_MASTER_KEY; REPORT_SIGNER экспортируется (раздел «Система»)
  documents/report-original-cipher.ts  ключ оригинала, AES-256-GCM: sealOriginal / openOriginal (ADR-0041)
  documents/report-original-store.ts   файлы оригиналов по дням, срок хранения, уборка раз в час (ADR-0041)
  documents/verify.controller.ts  публичные GET /verify/:number, POST /verify, POST /verify/:number/original; лимит частоты по IP
  presets/report-presets.controller.ts   «Мои отчёты»: /report-presets
  presets/report-presets.service.ts      свои наборы, право на тип (из REPORT_CATALOG), аудит
  presets/report-presets.repository.ts   report_presets и четыре таблицы области
```

Шрифты — `packages/server/assets/fonts/` (Noto Sans Regular/Bold и Noto Sans Math, `hinted/ttf`, OFL; README там же).

shared: `reports/catalog.ts` (`REPORT_CATALOG`), `reports/result.ts` (`ReportResult`, `isReportSectionEmpty`), `reports/chart.ts` (`chartScale`, `chartLabelEvery`), `reports/params.ts`
(`reportQuerySchema`), `reports/period.ts` (`resolveReportPeriod`), `reports/presence.ts` (`presenceQuerySchema`, `PresenceSnapshot`), `reports/presets.ts` (`saveReportPresetSchema`, `ReportPreset`, `presetToReportQuery`), `reports/document-number.ts`, `reports/document.ts`
(`ReportDocumentPublic`), `time/zoned.ts`, тексты — `messages/reports.ts`
(`REPORT_MESSAGES`).

## API

| Маршрут | Право | Ответ |
|---|---|---|
| `GET /api/reports/passages` | `reports.view` | `ReportResult` — «Проходы за период» |
| `POST /api/reports/passages/pdf` | `reports.view`, `@AllowInRestrictedMode` | PDF-документ того же отчёта ([документы и проверка](pdf.md#документы-и-проверка)) |
| `GET /api/reports/presence`, `/evacuation` | `reports.view` | `ReportResult` — «Кто на объекте», «Эвакуационный список» ([присутствие](presence.md#присутствие)) |
| `POST /api/reports/presence/pdf`, `/evacuation/pdf` | `reports.view`, `@AllowInRestrictedMode` | PDF-документ |
| `GET /api/reports/timesheet`, `/timesheetDays` | `reports.timesheet` | `ReportResult` — «Табель», «Табель по дням» ([табель](attendance.md#табель)) |
| `POST /api/reports/timesheet/pdf`, `/timesheetDays/pdf` | `reports.timesheet`, `@AllowInRestrictedMode` | PDF-документ |
| `GET /api/reports/lateness` | `reports.timesheet` | `ReportResult` — «Опоздания и ранние уходы» ([опоздания](attendance.md#опоздания-и-не-пришли-сегодня)) |
| `GET /api/reports/notArrived` | `reports.view` | `ReportResult` — «Не пришли сегодня» |
| `POST /api/reports/lateness/pdf`, `/notArrived/pdf` | право отчёта, `@AllowInRestrictedMode` | PDF-документ |
| `GET /api/reports/violations`, `/departmentAttendance` | `reports.view` | `ReportResult` — «Нарушения», «Посещаемость подразделений» ([нарушения и посещаемость](attendance.md#нарушения-и-посещаемость)) |
| `POST /api/reports/violations/pdf`, `/departmentAttendance/pdf` | `reports.view`, `@AllowInRestrictedMode` | PDF-документ |
| `GET /api/presence` | `reports.view` | `PresenceSnapshot` — табло |
| `GET /api/presence/summary` | `reports.view` | `PresenceSummary` — зоны и общее число |
| `GET/POST /api/report-presets`, `GET/PUT/DELETE /api/report-presets/:id` | `reports.view` | «Мои отчёты» ([сохранённые отчёты](presets.md#сохранённые-отчёты)) |
| `GET /api/verify/:number` | `@Public` | `ReportDocumentPublic` — метаданные документа |
| `POST /api/verify` | `@Public`, `@AllowInRestrictedMode` | `{ match: true, document }` или `{ match: false }` |
| `POST /api/verify/:number/original` | `@Public`, `@AllowInRestrictedMode` | PDF-оригинал по ключу из QR (ADR-0041) |

Маршрут на отчёт, а не `GET /reports/:type`: у каждого свой `@RequirePermissions(REPORT_CATALOG.x.permission)`, и
матричный тест прав видит каждый отчёт. `GET` — отчёт открывается в ограниченном режиме лицензии
([ADR-0027](../../adr/0027-license-restricted-mode-and-setup-code.md)), ссылку можно переслать.

**Параметры** (`reportQuerySchema`, общие для всех отчётов, query-строка):

| Параметр | Значение |
|---|---|
| `period` | `today`, `yesterday`, `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`, `custom` |
| | нет параметра — `REPORT_CATALOG[тип].defaultPeriod`: `today`, у табеля — `thisMonth` (подставляет `ReportsService`) |
| `from`, `to` | `ГГГГ-ММ-ДД`, включительно; обязательны при `custom` (иначе 400 с `fieldErrors.from`/`to`), `from ≤ to` |
| `departments` | id через запятую, ≤ 100; с вложенными, пока `includeNested` не `0` |
| `includeNested` | `1` (по умолчанию) / `0` |
| `personas`, `devices` | id через запятую, ≤ 100 |
| `territories` | номера зон через запятую, ≤ 100; зона — откуда **или** куда |
| `threshold` | минуты `0..600`, по умолчанию 0; поле формы «Не показывать меньше, мин» — у отчёта с `threshold` в `fields` |
| `archive` | `1` / `0` (по умолчанию) → `ReportQueryDto.archive: boolean`; «+ архивные события» ([ADR-0047](../../adr/0047-storage-retention-and-events-archive.md), п. 17) — только у отчёта с `REPORT_CATALOG[тип].archivable`, у остальных `archive=1` — 400 `common.validation` с `fieldErrors.archive` (`REPORT_ARCHIVE_UNSUPPORTED`; схема общая и типа не знает — проверяет `ReportsService` до очереди) |

Период — в часовом поясе сервера (`Intl…resolvedOptions().timeZone`, токен `REPORT_TIME_ZONE`). «Сейчас» — токен
`REPORT_CLOCK` (`() => Date`): тест «Не пришли сегодня» подставляет свою минуту. Неделя — с
понедельника; «эта неделя» и «этот месяц» — по сегодня включительно. Границы — `[полночь from, полночь после to)`
через `zonedDayStart` (смещение берётся на нужный момент: переход на летнее время учтён).

**Ошибки:** `reports.periodTooLong` (400, `fieldErrors.period`) — период длиннее `maxPeriodDays` отчёта (проверка до
транзакции); `reports.busy` (503) — очередь занята; `reports.timeout` (503) — Postgres отменил запрос (`57014`,
`isQueryCanceled`; `params.seconds` — 30, с архивом 120 и ещё `params.archive: 1`); `reports.tooLarge` (422, `params.maxRows`) — в PDF больше `REPORT_PDF_MAX_ROWS` строк.

## Лимиты (ADR-0029, п. 5)

- **Лимитер** `ReportLimiter`: одновременно 1 отчёт, ждут ещё 2, следующий — сразу `reports.busy`. Семафор — из
  `devices/runtime/semaphore.ts` как есть.
- **Транзакция чтения:** `prisma.$transaction(…, { timeout: 35 000, maxWait: 5 000 })`, первые запросы —
  `SET TRANSACTION READ ONLY` и `SET LOCAL statement_timeout = '30s'`. Аудита нет — прямой `$transaction`, не
  `withDomainEvents`. **С архивом** (`archive=1`, ADR-0047, п. 17) — `statement_timeout = '120s'` и
  `timeout: 125 000` (константы `ARCHIVE_*` в `reports.service.ts`): старые месяцы читаются с карты, а не из кэша.
  Лимитер тот же.
- **Архив журнала.** Граница — `EventsArchiveState.boundary()`, читается **до** транзакции; в контексте —
  `ReportContext.includeArchive`, `eventsSource` (`eventsSourceSql(includeArchive)`, он же `scope.source`) и
  `archiveBoundary`. С галочкой в подзаголовок добавляется `REPORT_MESSAGES.subtitleWithArchive` («Включая архивные
  события») — подзаголовок общий, поэтому строка попадает и в PDF, и в документ. **Без галочки** у `archivable` отчёта,
  чей период начинается раньше границы (`period.fromInstant < boundary`), первым примечанием идёт
  `{ tone: 'warning', text: REPORT_MESSAGES.archiveNotIncluded(…), kind: 'archiveNotIncluded' }` — молча неполного
  табеля не бывает. Граница в тексте — `archiveBoundaryText`: «01.03.2023», а если в поясе сервера это не полночь
  (пояс восточнее UTC) — «01.03.2023 03:00». По `kind` экран ставит кнопку «Показать с архивом»; PDF поле
  не читает.
- **Строк на экран** — `REPORT_SCREEN_ROW_LIMIT` (10 000, токен `REPORT_ROW_LIMIT`). Отчёт берёт `LIMIT rowLimit + 1`:
  лишняя строка — `truncated: true` и примечание «сузьте период или область»; показатели тогда считаются отдельным
  агрегатом по всему периоду.
- Кэша результатов на сервере нет (п. 7).

## Результат — `ReportResult`

Содержимое, а не вёрстка: заголовок, `subtitle` (период и область), `period`, `generatedAt`, `orientation`, `kpis`,
`sections` (`table` и `chart` — ниже «Раздел-график»; `table`: колонки с видом значения и относительной шириной `weight`, строки
`data | group | total` из ячеек `{ text, sort?, tone?, hint?, link? }`), `notes`, `truncated`, `rowCount`. Текст ячейки
готовит сервер (дата и время — `ДД.ММ.ГГГГ ЧЧ:ММ:СС` в поясе сервера) — экран, PDF и Telegram показывают одно и то же.
Все тексты — из `REPORT_MESSAGES`; русских строк в `modules/reports` нет (проверка кириллицы в CLAUDE.md охватывает
модуль).

Подзаголовок строит каркас и передаёт в `ReportContext.subtitle`: строка периода и по строке на заданный фильтр
(имена в порядке запроса, первые 5 и «и ещё N»; сотрудники и зоны — включая удалённых и скрытых).

## Раздел-график — `chart`

ADR-0029, «Последствия». `ReportChartSection`: `title`, `unit` (`%` | `people` | `hours`), `bars` по порядку
оси X (`label` «01.10», `value`, `tone?`, `hint?`), `target?` — линия нормы. Пустой раздел (`isReportSectionEmpty`) — без столбцов.
Общие правила (`shared/src/reports/chart.ts`): ось Y — `chartScale` (проценты — 0…100 четвертями; люди и часы — целый шаг
1/2/5 × 10ⁿ, 3–5 делений; все нули — 0…2; норма попадает в шкалу), подписи оси X — каждая N-я (`chartLabelEvery` по ширине
подписи и месту на столбец). Подписи единиц и значений — `REPORT_MESSAGES.chart` («92 %», «23 чел.», «норма 90 %»).

- **Экран** — `components/reports/ReportChart.tsx` ([DESIGN](../../ui/DESIGN.md), «График в отчёте»).
- **PDF** — `layoutChart` (`pdf-layout.ts`) раскладывает блок 160 pt (поле, деления, подписи), рендерер рисует: серые
  деления, столбцы заливкой по тону (`BAR_FILLS` — насыщеннее заливок ячеек), подписи оси X, норма — пунктиром, её
  подпись — легендой справа вверху. График не делится между страницами.
- **Telegram** (`summarizeReport`) — график не рисуется: строка «минимум 71 % (03.10), среднее 92 %».

Неразрывный пробел (`U+00A0`) в PDF не переносится: «92 %» и «10 000» ужимаются как одно слово (`BREAKING_SPACE` в
`pdf-layout.ts`).

## Как добавить отчёт

1. `REPORT_CATALOG` (`shared/src/reports/catalog.ts`): группа, право, поля формы, `maxPeriodDays`, ориентация,
   `defaultPeriod`.
2. `REPORT_MESSAGES` (`shared/src/messages/reports.ts`): название, описание, колонки, показатели, примечания.
3. Определение `definitions/<отчёт>.report.ts` — `@Injectable`, `implements ReportDefinition<'<отчёт>'>`; провайдер в
   `ReportsModule` и строка в реестре `ReportsService.definitions` (без неё — ошибка компиляции).
4. Два маршрута в `ReportsController` с `@RequirePermissions(REPORT_CATALOG.<отчёт>.permission)`: `GET <отчёт>` и
   `POST <отчёт>/pdf` (`@AllowInRestrictedMode`, `@HttpCode(200)`, тело — `this.exportPdf(...)`); `POST` — в список
   `RESTRICTED_MODE_MUTATIONS` матричного теста прав.
5. Тесты `reports.<отчёт>.e2e.spec.ts` (`createE2eApp`, `REPORT_TIME_ZONE` = `Europe/Moscow`): право, строки,
   длина периода.

Проходы — только через `effectivePassagesSql` (ниже).

Расчёт или строки по тысячам сотрудников — через `cooperativeMap` (`common/async/cooperative-map.ts`), а не
`Array.map`: сервер — один процесс, и секунды сплошного JS останавливают приём событий терминалов, SSE и остальные
запросы. Так считают `AttendanceLoader` и строки табеля (ADR-0037, п. 6); замер — «приём 100 событий во время
табеля» в `reports.load.spec.ts`.
