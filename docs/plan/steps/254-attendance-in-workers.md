# 254. Табель, опоздания, нарушения и посещаемость считаются в фоновом потоке

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md) · ADR-0050 · закрывает хвосты: T027, T037 (остаток)

## Зачем

После шага 253 PDF собирается в пуле, но расчёт табеля, опозданий, нарушений и посещаемости — по-прежнему в
основном потоке, нарезанный `cooperativeMap` на куски по 1 мс. Замер 253 (ПК под сторонней нагрузкой): с одним
табелем задержка цикла событий 70–113 мс, кадр звонка — до 245 мс; на Pi вчетверо хуже. Причины — не только расчёт
дней: 2000 сотрудников × 32 дня дней-планов в памяти основного потока (T027), сборка строк, а на выходе — объект на
70 000 ячеек, который Nest сериализует сплошным куском. После шага основной поток только читает БД и пересылает
байты; дни, строки и JSON ответа считаются на другом ядре. Шаг 255 решает по замеру этого шага, нужна ли
домофонии отдельная программа.

## Прочитать

- `docs/adr/0050-background-workers.md` — «Решение», «Последствия»
- `docs/modules/reports/framework.md` — «Структура», «Лимиты», «Как добавить отчёт»; `docs/modules/reports/attendance.md`
  — оглавление и первый абзац каждого раздела
- код: `common/workers/worker-pool.ts`, `worker-protocol.ts`, `workers/tasks.ts`, `modules/reports/pdf/report-pdf.task.ts`,
  `report-pdf-renderer.ts` (перевод ошибок пула), `reports.service.ts`, `report-definition.ts`, `reports.controller.ts`,
  `attendance/attendance-loader.ts`, `attendance/attendance-cells.ts`, все шесть определений на `AttendanceLoader`
  (`definitions/timesheet`, `timesheet-days`, `lateness`, `not-arrived`, `violations`, `department-attendance`),
  `work-time/work-schedule-resolver.ts`, `documents/report-documents.service.ts` (`export`, `register`, `adjustResult`),
  `notifications/deliveries/report-delivery-scheduler.ts` (`build`), `common/async/cooperative-map.ts`
- тесты: `attendance/attendance-loader.integration.spec.ts`, `reports.load.spec.ts`,
  `system/event-loop/event-loop-lag.load.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **Отчёт на расчёте рабочего времени делится на две части.** `load(ctx)` — в основном потоке, внутри транзакции
   чтения: только SQL, на выходе — входные данные расчёта (`…Input`). `compose(input)` — чистая функция в пуле
   (задача `reports.compose`): графики на дни, `computeAttendance`, строки, показатели, примечания, JSON ответа.
   Транзакция закрывается до расчёта — БД не держится, пока считается табель. Шесть отчётов: `timesheet`,
   `timesheetDays`, `lateness`, `notArrived`, `violations`, `departmentAttendance`. `passages`, `presence`,
   `evacuation` остаются как есть (строки — прямо из SQL, расчёта нет).
2. **Через границу потоков — байты, а не дерево объектов.** Замер 2026-11-12 (ПК): `postMessage` результата табеля
   2000 × 35 ячеек — 41 мс основного потока, `structuredClone` — 51 мс, `JSON.stringify` — 17 мс, `JSON.parse` — 12 мс;
   на Pi — вчетверо дольше. Поэтому `compose` возвращает `{ json: Uint8Array, meta: ReportMeta }`: `json` — UTF-8
   `ReportResult` (передачей буфера), `meta` — мелкие поля, которые нужны основному потоку. Экран получает `json`
   как есть, задача PDF принимает `json` и разбирает его сама. Основной поток большой результат не разбирает и не
   сериализует.
3. **Проходы в поток — столбцами.** Строки проходов (до сотен тысяч) уходят не массивом объектов, а
   `{ personaIndex: Int32Array; at: Float64Array; from: Int32Array; to: Int32Array }` (`-1` — нет зоны), передачей
   буферов. Запрос проходов — **пачками по 250 сотрудников** (T027): Prisma не разворачивает в основном потоке
   весь месяц всех людей разом, каждая пачка сразу складывается в столбцы.
4. **Графики на дни — в потоке, по сотруднику** (T027). `WorkScheduleResolver` делится: `loadInputs(db, personaIds,
   from, to)` — шесть запросов, как сейчас, на выходе — `ScheduleInputs` (подразделения сотрудников, цепочки,
   строки назначений, графики, праздники; всё мелкое); чистая `resolvePersonaDays(inputs, personaId, dates)` —
   `scheduleOnDate` → `planDay` с тем же кэшем «график + дата». В потоке дни-планы сотрудника живут, пока считается
   его строка; держатся до конца только там, где отчёт их показывает (`timesheetDays`, колонка «План»).
5. **Лимитер отчётов охватывает `load` и `compose`** — это и есть расчёт отчёта; входные данные двух отчётов в
   памяти не копятся. PDF — после лимитера, как в шаге 253.
6. **Приоритет и отмена — как у PDF.** Экран и выгрузка — `interactive`, рассылка — `background`. GET отчёта
   передаёт сигнал обрыва (`abandonedBy`): ушёл браузер — расчёт в потоке останавливается, ответ — `reports.exportCanceled`
   (его уже некому получить). Ошибки пула → `reports.busy` / `reports.tooHeavy` / `reports.exportCanceled` —
   одной функцией для PDF и расчёта (`reportPoolError`, выносится из `report-pdf-renderer.ts`).
7. **Обработка фото в пул не переносится.** Замер 2026-11-12 (ПК): превью и лицо для терминала из JPEG 6000 × 4000 —
   950 мс работы `Bun.Image`, задержка цикла событий за это время — не больше 2,4 мс: кодеки Bun уже работают в
   своих потоках. Записать в ADR-0050 («Последствия»), кода не трогать.
8. **`cooperativeMap` удаляется** вместе со спеком: после шага у него нет вызовов.
9. **Подзаголовок, «сформирован» и примечание об архиве — во входе `compose`**, а не правкой готового объекта:
   `adjustResult` (рассылка с опозданием, `generatedAt`) и `archiveWarning` передают свои строки в контекст
   расчёта. Править результат после потока нельзя — он уже байты.

## Сделать

**shared**

- `reports/result.ts`: `ReportMeta` — `reportType`, `title`, `period`, `generatedAt`, `rowCount`, `truncated`,
  `summary: NotificationTextWithIcon` (`summarizeReport` считается в потоке — рассылке-сводке не нужен весь
  результат). Если `NotificationTextWithIcon` лежит в `notifications/` — тип импортируется оттуда, без
  дублирования.

**server — расчёт графиков**

- `work-time/work-schedule-resolver.ts`: `loadInputs` (запросы — без изменений) и `ScheduleInputs` (только
  `Map`/массивы/строки — проходят `postMessage`); `resolve` остаётся обёрткой `loadInputs` + `resolvePersonaDays` для
  каждого сотрудника (вызовы вне отчётов и тесты резолвера не меняются).
- `work-time/schedule-days.ts` (новый, без Nest и Prisma): `resolvePersonaDays`; `toWorkScheduleItem` — если он
  тянет Nest-сервис, вынести чистую часть сюда же.

**server — отчёты**

- `report-definition.ts`: `ComposedReportDefinition<T, I>` — `load(ctx): Promise<I>`; рядом — `ComposeContext`
  (сериализуемая часть `ReportContext`: `period`, `query`, `timeZone`, `now` ISO-строкой, `rowLimit`, `subtitle`,
  `leadingNotes`, `generatedAt`). Старый `ReportDefinition` остаётся для трёх отчётов из п. 1.
- `attendance/attendance-loader.ts`: `load` → `AttendanceInput` — сотрудники (поля `PersonaAttendance.persona`),
  `ScheduleInputs`, правила графиков, отсутствия, проходы столбцами (п. 3), даты расчёта (с днём до периода).
  `attendance/attendance-compute.ts` (новый, чистый): `computePersonaAttendance(input, onPersona)` — по одному
  сотруднику: дни-планы → `computeAttendance` → `.slice(1)` → `summarizeAttendance`; то, что сейчас возвращает
  `load`, но без `cooperativeMap`.
- `compose/` (новая папка, только чистые функции): `<тип>.compose.ts` — всё, что сейчас после SQL в `run` каждого из
  шести определений; `compose/index.ts` — таблица `type → compose`. `attendance-cells.ts` — проверить, что он без
  Nest и Prisma (тип `PersonaAttendance` — переносится в `attendance-compute.ts`).
- `definitions/<тип>.report.ts` шести отчётов: остаётся только `load` (SQL, календарь, двери «только кнопка
  выхода», события терминала у нарушений, «кто внутри» у посещаемости — как сейчас запрашивают).
- `compose/report-compose.task.ts`: задача `reports.compose` — `{ type, context, input }` → `compose` →
  `ReportResult` → `{ json, meta }`, `transfer: [json.buffer]`; строка в `workers/tasks.ts`.
- `pdf/report-pdf.task.ts`: вход — `json` (байты передачей), а не `ReportResult`; `ReportPdfRenderer.render`
  принимает `ReportOutput`.
- `reports.service.ts`: `ReportOutput = { meta: ReportMeta; json: Uint8Array }`. `run` и `document` возвращают
  `ReportOutput` для всех девяти отчётов: шесть — `load` в транзакции, затем `pool.run('reports.compose', …)`; три
  прежних — `run` как сейчас, затем `JSON` и `meta` в основном потоке (их результат мал). Опции
  `{ priority?, signal?, extraSubtitle?, generatedAt? }`. `decodeReport(output): ReportResult` — для тестов.
- `reports.controller.ts`: GET шести отчётов отдаёт `json` с `Content-Type: application/json; charset=utf-8`
  (тело — байты, Nest не сериализует) и передаёт `abandonedBy(request)`; три прежних — так же, единообразно.
- `documents/report-documents.service.ts`: регистрация — по `meta`; `adjustResult` → опции расчёта (п. 9);
  `ExportResult.result` → `meta`.
- `notifications/deliveries/report-delivery-scheduler.ts`: сводка и имя файла — из `meta`
  (`meta.summary` вместо `summarizeReport(result)`), `priority: 'background'` и для сводки.
- `common/async/cooperative-map.ts` и спек — удалить (п. 8).

**замер**

- `event-loop-lag.load.spec.ts`: прогнать; цифры — в шапку («после шага 254»). Порог (новый `expect`): максимум
  цикла в фазах 2 и 3 — не больше максимума фазы 1 плюс 20 мс. Сравнение фаз одного прогона, а не с числом из
  шапки: машина под сторонней нагрузкой даёт разный фон.
- `reports.load.spec.ts`: пороги не меняются; «приём 100 событий во время табеля» — записать новый множитель в
  комментарий (T008).

## Не делать

- `passages`, `presence`, `evacuation` в пул — не переносить (п. 1).
- Отмену SQL отчёта по обрыву — нет; останавливается только расчёт в потоке.
- Отдельный процесс домофонии — шаг 255 (по цифрам этого шага).
- Менять формат ответа для клиента: тело — тот же `ReportResult`, клиент не трогается.
- Потоки на «Мониторинге» и в health — нет.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `schedule-days.spec.ts` › «дни сотрудника — те же, что у прежнего resolve» | на наборе назначений сотрудника и подразделений — совпадает с `resolve` |
| `work-schedule-resolver.integration.spec.ts` (есть) | проходит без изменений |
| `attendance-loader.integration.spec.ts` › «проходы пачками по 250 — тот же результат» | 600 сотрудников: `computePersonaAttendance` по входу = прежний результат на тех же данных |
| `attendance-loader.integration.spec.ts` › «проходы столбцами: нет зоны — −1, порядок по сотруднику и времени» | |
| `attendance-loader.integration.spec.ts` (остальные) | переписаны на `load` + `computePersonaAttendance`, проверки те же |
| `report-compose.task.spec.ts` › «результат — байты JSON, meta совпадает с результатом» | `decodeReport` = объект; `meta.rowCount`, `title`, `summary` |
| `report-compose.task.spec.ts` › «буфер возвращается передачей» | после ответа буфер потока отсоединён (`byteLength` 0 у исходного) |
| `reports.timesheet.e2e.spec.ts` › «табель считается в пуле» | HTTP-ответ — тот же `ReportResult`, `Content-Type` JSON; счётчик задач пула вырос |
| `reports.timesheet.e2e.spec.ts` › «обрыв до ответа — расчёт остановлен» | оборванный GET — задача пула отменена (`stats().busy` → 0 сразу) |
| `reports.timesheet.e2e.spec.ts` › «пул переполнен — reports.busy» | пул с `maxQueued: 0` и занятым потоком |
| `reports.archive.e2e.spec.ts` (есть) › примечание «архив не включён» | доходит через `leadingNotes` |
| `report-documents.e2e.spec.ts` (есть) | PDF из байтов расчёта, документ зарегистрирован по `meta` |
| `report-deliveries.e2e.spec.ts` › «сводка рассылки — из meta, с опозданием — строка в подзаголовке» | |
| e2e остальных пяти отчётов (есть) | проходят без изменения проверок |
| `event-loop-lag.load.spec.ts` › «звонок + табель + проходы» | порог из «Сделать» |

Замер: `bun run test:load` — `event-loop-lag` и `reports.load`, цифры — в шапки спеков и в строку 254 плана этапа.

## Обновить документы

- `docs/adr/0050-background-workers.md` — «Решение»: расчёт отчётов в пуле, байты через границу (с цифрами п. 2),
  проходы столбцами; «Последствия»: фото не переносится (п. 7).
- `docs/modules/reports/framework.md` — «Структура»: `load` / `compose`, `ReportOutput`; «Лимиты»: лимитер — `load`
  и `compose`; «Как добавить отчёт»: отчёт с расчётом — `load` + `compose`.
- `docs/modules/reports/attendance.md` — где считается (поток, пачки по 250), без истории шагов.
- `docs/modules/work-time.md` — раздел о `WorkScheduleResolver`: `loadInputs` + `resolvePersonaDays`.
- `docs/plan/BACKLOG.md` — T037 удалить; T027 сократить до «замер на плате: 2000 человек × 93 дня, 5000 × 31» с
  «Куда» `Ф5 · скрипт` (код сделан, замер на Pi остаётся приёмке); T008 — новый множитель.
- `docs/plan/stage7-launch.md` — строка 254: цифры после шага; строка 255 — вывод «нужен / не нужен» по замеру.

## Готово, когда

- [ ] Шесть отчётов считаются в фоновом потоке; основной поток не держит дни-планы всех сотрудников и не
  сериализует большой результат.
- [ ] Во время табеля и PDF задержка цикла событий — не больше фона «звонок + проходы» плюс 20 мс (порог в
  `event-loop-lag.load.spec.ts`), цифры записаны.
- [ ] Ответ экрана, PDF и рассылки — те же, что до шага (e2e без изменения проверок).
- [ ] Оборванный запрос отчёта останавливает расчёт в потоке.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
