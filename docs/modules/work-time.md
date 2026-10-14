# Рабочее время: work-time

`packages/server/src/modules/work-time/` · Решения — [ADR-0031](../adr/0031-work-time-accounting.md), план —
[stage4, «Рабочее время»](../plan/stage4-reports.md#рабочее-время). Образец устройства — справочник расписаний
доступа ([directories](directories.md#schedules--расписания)), но таблицы и код `schedules` здесь не используются:
расписание доступа («пускать 7:00–22:00») — не рабочее время («работает 9:00–18:00»).

Устроен как справочник: `controller` → `service` (транзакция через `withDomainEvents` + `AuditWriter`) →
`repository(db: PrismaLike, …)`. Устройства не затрагивает: в `SYNC_RULES` события `workSchedule.*`, `holiday.*`, `absence.*`,
`workScheduleAssignment.*` — `none`.

```
work-time.module.ts
work-schedules.controller.ts / .service.ts / .repository.ts
holidays.controller.ts / .service.ts / .repository.ts      — производственный календарь (шаг 149)
absences.controller.ts / .service.ts / .repository.ts      — отсутствия (шаг 149)
work-schedule-assignments.controller.ts / .service.ts / .repository.ts — назначения с даты (шаг 150)
work-schedule-resolver.ts · department-chain.ts — смены сотрудников на период для отчётов (шаг 150)
```

## Графики работы (шаг 148)

Три вида (`WORK_SCHEDULE_KINDS`):

| Вид | Дни | Начало смены |
|---|---|---|
| `weekly` | 7 строк, `day_index` 1 = Пн … 7 = Вс | задано у рабочего дня |
| `cycle` | `cycle_length` строк (2..28), день №1 — `cycle_anchor` | задано у рабочего дня |
| `flexible` | 7 строк по дням недели | нет: только норма минут (`duration_minutes`), опоздания не считаются |

- Смена — начало (минута суток 0..1439) + длительность (1..1440) + перерыв (меньше длительности). Конец может быть
  на следующий день; смена относится к дню **начала** (ADR-0031, п. 2).
- Выходной — без начала и длительности, перерыв 0.
- Допуски опоздания и раннего ухода — 0..120 минут; способ подсчёта `calculation` — `firstLast` (по умолчанию) или
  `intervals`; `respect_holidays` — праздники у сменного цикла (у `weekly`/`flexible` действуют всегда, шаг 149).
- Сохранение — целиком: `PUT` обновляет строку графика (блокирует её от параллельного `PUT`), затем
  `deleteMany` + один `createMany` дней. Без изменений — без записи и события.
- У не-цикла длина и опорная дата цикла обнуляются схемой, а не отвергаются: форма может прислать их при смене вида.
- Назначенный график не удаляется (шаг 150, ниже): предварительный подсчёт назначений + перехват `P2003` вокруг
  транзакции → `workSchedule.inUse` (409, `params`: `workScheduleId`, `name`, `departments`, `personas` — в любой
  строке истории, сотрудники включая удалённых).

### «Смена на дату» — `shared/src/work-time/schedule.ts`

`planDay(schedule, date, holiday) → PlannedDay` — `shift` (начало, длительность, перерыв), `norm` (свободный график:
норма и перерыв), `dayOff` или `holiday`. Одна функция для сервера (табель, шаг 153) и клиента (предпросмотр календаря, шаг
151). День недели и разница дат считаются в UTC от строки `ГГГГ-ММ-ДД` (`isoWeekday`, `daysInclusive` из
`time/zoned.ts`) — пояс машины не сдвигает день. День цикла — математический остаток: даты до опорной тоже
работают. Праздники — третьим параметром (шаг 149, ниже).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/work-schedules` | `workTime.view` | — | `WorkScheduleListItem[]` (с днями, по имени; `usage` — шаг 151) |
| `GET /api/work-schedules/:id` | `workTime.view` | — | `WorkScheduleItem` |
| `POST /api/work-schedules` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` |
| `PUT /api/work-schedules/:id` | `workTime.manage` | `saveWorkScheduleSchema` | `WorkScheduleItem` (дни заменяются целиком) |
| `DELETE /api/work-schedules/:id` | `workTime.manage` | — | 204 |

- **Счётчики в списке (шаг 151):** `usage: { departments, personas }` — сколько подразделений и **неудалённых**
  сотрудников ссылаются на график в любой строке истории назначений (строка сотрудника «как у подразделения» не
  считается). Два запроса группировки на весь список, а не на график: `WorkScheduleAssignmentsRepository.
  countDepartmentsBySchedule` и `PersonasRepository.countActiveByWorkSchedule` (фильтр удалённых — в репозитории
  сотрудников, `activePersonasSql`). Запрет удаления (`workSchedule.inUse`) считает и удалённых — график, назначенный
  только удалённому сотруднику, в списке «Не назначен», а удалить его нельзя (хвост шага 150).

- Ошибки: имя занято — `workSchedule.nameTaken` (409, `fieldErrors.name`); нарушения схемы — 400 с путями
  `days.<i>.startMinute`, `days.<i>.breakMinutes`, `cycleAnchor`, `days` (число дней).
- Журнал: `workSchedule.created/updated/deleted` (группа «Рабочее время», `workTime.view`), `entityType =
  'workSchedule'`, `entityId` — id графика. SSE на клиенте → `queryKeys.workSchedules.all`.

## Производственный календарь (шаг 149)

Таблица `holidays` — одна строка на дату (ADR-0031, п. 3). Виды (`HOLIDAY_KINDS`):

| Вид | Что значит | `planDay` у `weekly` / `flexible` | у `cycle` с `respectHolidays` |
|---|---|---|---|
| `holiday` | нерабочий праздник | `{ kind: 'holiday' }` — даже если день и так выходной | `holiday` |
| `workday` | рабочий перенос: работают по графику дня недели `replaces_weekday` | план дня `replaces_weekday` на эту дату | не действует — переносы для пятидневки |
| `short` | предпраздничный | смена (норма) короче на 60 мин, не короче 60 мин; перерыв ужимается до «меньше длительности»; `shortened: true`. Выходной так и остаётся выходным | то же |

У цикла без `respectHolidays` календарь не действует совсем (суточная охрана работает и 1 января).

- Заполняет оператор. `POST /holidays/fixed` добавляет неизменные праздники РФ года (`FIXED_RU_HOLIDAYS`: 1–8
  января, 23 февраля, 8 марта, 1 и 9 мая, 12 июня, 4 ноября; названия — `WORK_TIME_MESSAGES.fixedHolidays`)
  одной командой `INSERT … ON CONFLICT DO NOTHING`: дату, которую оператор уже внёс, не трогает. Переносы года не
  зашиты — их ежегодно устанавливает постановление. Из интернета календарь не загружается.
- `PUT /holidays/:date` — вставка или замена (upsert одной командой). У не-переноса `replacesWeekday` обнуляется
  схемой, а не отвергается. Без изменений — без записи и события.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/holidays?year=2027` | `workTime.view` | год 2000–2100 | `HolidayItem[]` по дате |
| `PUT /api/holidays/:date` | `workTime.manage` | `saveHolidaySchema` (`kind`, `name` 1–100, `replacesWeekday?`) | `HolidayItem` |
| `DELETE /api/holidays/:date` | `workTime.manage` | — | 204; даты нет — 404 |
| `POST /api/holidays/fixed` | `workTime.manage` | `{ year }` | 200 `{ added }` |

- Ошибки: перенос без дня недели — 400, `fieldErrors.replacesWeekday`; год вне диапазона — 400.
- Журнал: `holiday.saved/deleted` (`entityType = 'holiday'`, `entityId` — дата `ГГГГ-ММ-ДД`), `holiday.fixedAdded`
  (год и число в тексте, `affectedCount`); ничего не добавлено — записи нет. SSE → `queryKeys.holidays.all` (событие
  не знает год).

## Отсутствия (шаг 149)

Таблица `absences` (ADR-0031, п. 5): `vacation` (отпуск), `sick` (больничный), `businessTrip` (командировка),
`dayOff` (отгул), `other`. Даты включительно, любое прошлое допустимо, длительность ≤ 366 дней. Названия и буквы
для табеля (как в Т-13: «ОТ», «Б», «К», «ОГ», «ДР») — `WORK_TIME_MESSAGES.absenceKinds`, заказчик меняет там.

**Правило пересечений.** Отсутствия одного сотрудника не пересекаются (`date_from <= :to AND date_to >= :from`;
стык «по 10-е» и «с 11-го» — можно). Без гонок: транзакция сервиса сначала блокирует строку активного сотрудника
(`PersonasRepository.lockById` — `SELECT … WHERE deleted_at IS NULL FOR UPDATE`), потом ищет пересечения (при
изменении — кроме себя). Второй параллельный запрос ждёт блокировку и видит первое отсутствие → 409. Удаление
встаёт в ту же очередь. Не `EXCLUDE`: нужен `btree_gist`.

- Мягко удалённый сотрудник: отсутствия остаются (история, в списке — `personaDeleted: true`), новые и изменение —
  `persona.notFound` (404); удалить старую запись можно.
- Сотрудника в записи сменить нельзя — `absence.personaChanged` (400).
- Список читает ФИО и подразделение через связь `absence → persona`, без фильтра удалённых (история) — поэтому не
  через `PersonasRepository`.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/absences?from=&to=&personas=&departments=&includeNested=` | `workTime.view` | период ≤ 366 дней; `includeNested` `1`/`0`, по умолчанию `1` | `AbsenceItem[]` (с ФИО и подразделением) — задевающие период, по дате начала |
| `POST /api/absences` | `workTime.manage` | `saveAbsenceSchema` | 201 `AbsenceItem` |
| `PUT /api/absences/:id` | `workTime.manage` | `saveAbsenceSchema` | `AbsenceItem` |
| `DELETE /api/absences/:id` | `workTime.manage` | — | 204 |

- Ошибки: `absence.overlaps` (409, `params`: `absenceId`, `personaId`, `dateFrom`, `dateTo` в виде `ДД.ММ.ГГГГ`);
  `persona.notFound` (404); `absence.personaChanged` (400); конец раньше начала / длиннее 366 дней — 400 на `dateTo`.
- Журнал: `absence.created/updated/deleted` с сотрудником (`persona_id` — запись видна в журнале по нему) и
  `entityType = 'absence'`. ФИО — именительный падеж: «Иванов Иван: отпуск с 01.11.2026 по 14.11.2026». SSE →
  `queryKeys.absences.all` (список и отсутствия сотрудника).

## Назначение графиков с даты (шаг 150)

Таблицы `department_work_schedules (department_id, valid_from)` и `persona_work_schedules (persona_id, valid_from)` —
одна строка на дату, история не переписывается (ADR-0031, п. 4). У сотрудника `work_schedule_id NULL` — с этой даты
«как у подразделения». FK на график — `Restrict`, на владельца — `Cascade`.

**Правило даты** — `scheduleOnDate(date, personaRows, departmentChain)` в `shared/src/work-time/assignments.ts`:
строка сотрудника с наибольшей `valid_from ≤ дата` (если не `null`) → иначе ближайшее подразделение вверх по дереву, у
которого есть строка `≤ дата` → иначе «без графика». Строки — в любом порядке. Подразделение сотрудника на прошлую
дату не хранится — берётся **текущее** (ADR-0031, «Последствия»): перевод меняет график по подразделению и для
прошлых дней текущего месяца; нужна точность — личное назначение.

- **Закрытый месяц:** `valid_from` раньше первого числа текущего месяца (`firstOpenAssignmentDate(localDateString)`)
  → `workScheduleAssignment.closedMonth` (400, `fieldErrors.validFrom`, `params.minDate` — с какой даты можно).
- `PUT` с уже существующей `valid_from` — замена строки (`upsert` одной командой); то же значение — без записи и
  события.
- `DELETE` — только строка с `valid_from > сегодня`; иначе `workScheduleAssignment.alreadyActive` (409). Отменить
  действующий график = назначить другой (у сотрудника — `null`) с сегодняшнего дня. Строки нет — 404.
- Сотрудник мягко удалён — `persona.notFound` (404): чтение через `PersonasRepository.findActiveNameAndDepartment`,
  в транзакции — `lockById` (параллельное удаление не проскочит). Подразделения нет — `common.notFound`.
- График не найден (или удалён между проверкой и записью — `P2003`) —
  `workScheduleAssignment.scheduleNotFound` (422, `fieldErrors.workScheduleId`).
- **Ответ** всех шести маршрутов — `WorkScheduleAssignments`: `history` (свои строки, новые сверху, с именем
  графика) и `effective` — что действует **сегодня**: `{ workScheduleId, name, source: 'persona' | 'department' |
  'none', departmentId?, departmentName? }` («по подразделению «Склад»» — `source: 'department'` с подразделением,
  чья строка действует: своим или выше по дереву). Цепочка подразделений строится в памяти из всего дерева
  (`department-chain.ts`, один запрос; цикл в повреждённом дереве обход обрывает).

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/departments/:id/work-schedules` | `workTime.view` | — | `WorkScheduleAssignments` |
| `PUT /api/departments/:id/work-schedules` | `workTime.manage` | `{ validFrom, workScheduleId }` | то же |
| `DELETE /api/departments/:id/work-schedules/:validFrom` | `workTime.manage` | — | то же |
| `GET /api/personas/:id/work-schedules` | `workTime.view` | — | то же |
| `PUT /api/personas/:id/work-schedules` | `workTime.manage` | `{ validFrom, workScheduleId: string \| null }` | то же |
| `DELETE /api/personas/:id/work-schedules/:validFrom` | `workTime.manage` | — | то же |

Маршруты у подразделения и сотрудника, но контроллер — в `work-time` (права `workTime.*`).

- Журнал: `workScheduleAssignment.saved/deleted` с сотрудником (`persona_id`) или подразделением (`department_id`);
  график — `entityType = 'workSchedule'`. Текст: «Иванов Иван: с 01.11.2026 — график «Сутки через трое»»,
  «подразделение «Склад»: с 01.11.2026 — график «Пятидневка»», «…— как у подразделения» (подстановки —
  `WORK_TIME_MESSAGES.assignment`). SSE → `queryKeys.workScheduleAssignments.all` (назначение подразделению меняет
  «действует сегодня» у вложенных и сотрудников); тот же ключ будят `department.updated/moved/movedToRoot`,
  `persona.updated/bulkUpdated`, `workSchedule.updated`.

### `WorkScheduleResolver` — смены на период (для отчётов шагов 153–156)

`resolve(db, personaIds, from, to) → Map<personaId, ResolvedDay[]>`, `ResolvedDay = { date, workScheduleId, planned:
PlannedDay | { kind: 'noSchedule' } }`. Загрузка — **шесть запросов на любое число сотрудников**: сотрудники с текущим
подразделением (`PersonasRepository.findDepartmentIdsByIdsIncludingDeleted` — удалённые входят: отчёт за прошлое
показывает и уволенного; несуществующий id в результат не попадает), дерево подразделений, строки назначений
сотрудников и подразделений их цепочек (`valid_from ≤ to`), графики с днями, праздники периода. Дальше — в памяти:
`scheduleOnDate` → `planDay`; план «график + дата» считается один раз на всех. Тест
`work-schedule-resolver.integration.spec.ts` считает запросы через `$extends` (`$allOperations`): 10 и 200 сотрудников
— одинаково.

## Расчёт дня (шаг 153) — `shared/src/work-time/attendance.ts`

`computeAttendance({ timeZone, now, days, moves, absences }) → AttendanceDay[]` — одна чистая функция на табель,
опоздания и нарушения (шаги 154–156): без БД, без `Date.now()` (время — `now`), местное время — только через
`time/zoned.ts` (`zonedInstant`, `zonedDayStart`, `zonedDateString`), от пояса процесса не зависит.
`summarizeAttendance(days)` — строка «Итого». Правила — [ADR-0031](../adr/0031-work-time-accounting.md), п. 6–7,
уточнённые до кода в задании [шага 153](../plan/steps/153-attendance-engine.md) (номера правил 1–13 — оттуда же, они
перечислены в шапке файла).

- **Константы:** `EARLY_ARRIVAL_WINDOW = 240` и `LATE_DEPARTURE_WINDOW = 360` — окно смены `[начало − 4 ч, конец + 6 ч)`;
  `BREAK_DEDUCT_AFTER = 240` — перерыв вычитается, только если пробыл не меньше 4 ч.
- **Куда идёт проход:** в окно смены, к интервалу которой он ближе (при равенстве — более ранней); вне окон — в местные
  сутки своего дня, если у дня нет смены (выходной, праздник, `norm`, без графика); иначе игнорируется. Окно дня без
  смены — местные сутки: по нему же `pending` у свободного графика.
- **Минуты** — полные (отбрасывается остаток): опоздание 09:05:40 при допуске 5 — 5 минут, не опоздание.
- **День отсутствия** (решение заказчика 2026-10-14): только времена (`firstIn`, `lastOut`, `workedMinutes`) и
  `workedDuringAbsence`; `plannedMinutes = null`, опоздания, раннего ухода, недоработки и переработки нет. Поэтому
  норма итога — без дней отсутствия.
- **`noEntry`** — первый вход окна не снаружи (переход между зонами) **или** проходы есть, а входа нет вовсе (только
  выходы). `workedOnDayOff` — выходной и праздник; у «без графика» — нет (иначе весь период такого сотрудника — нарушения).
- **Вход:** проходы — с запасом окна (см. `AttendanceInput.moves`); проход без направления (`from` и `to` пусты)
  отбрасывается. Окна считаются только у дней из `days`: ночная смена дня **до** периода свои утренние проходы не
  заберёт — они лягут в окно или сутки первого дня периода (лишний выход, «работал в выходной»). Табелю — передавать в `days` и день до периода, отбрасывая его строку.

## Таблицы

`work_schedules`, `work_schedule_days`, `holidays`, `absences`, `department_work_schedules`, `persona_work_schedules` —
[DATA_MODEL](../DATA_MODEL.md). CHECK руками в миграциях
`20261014104721_work_schedules` и `20261014111552_holidays_absences`; назначения (`20261014120337_work_schedule_assignments`) —
без CHECK: «не раньше 1-го числа текущего месяца» зависит от «сегодня», проверяет сервис.

## Файлы

| Файл | Что |
|---|---|
| `shared/src/work-time/schedule.ts` | Виды, способы подсчёта, `WorkScheduleDefinition`, `planDay` |
| `shared/src/schemas/work-schedule.ts` | `saveWorkScheduleSchema` (правила по виду графика — `superRefine`), `WorkScheduleItem`, `WorkScheduleListItem` + `WorkScheduleUsage` |
| `shared/src/work-time/holidays.ts` | `HOLIDAY_KINDS`, `HolidayInfo`, `FIXED_RU_HOLIDAYS` |
| `shared/src/work-time/absences.ts` | `ABSENCE_KINDS`, лимиты |
| `shared/src/schemas/holiday.ts` · `absence.ts` | `saveHolidaySchema`, `saveAbsenceSchema`, `absenceListQuerySchema`, `HolidayItem`, `AbsenceItem` |
| `shared/src/messages/work-time.ts` | `WORK_TIME_MESSAGES`: названия праздников, виды дня, виды отсутствий и буквы табеля |
| `shared/src/work-time/assignments.ts` | `scheduleOnDate` (какой график на дату), `firstOpenAssignmentDate`, `isAssignmentPending`, `datesBetween` |
| `shared/src/work-time/attendance.ts` | `computeAttendance`, `summarizeAttendance`, константы окон и перерыва |
| `shared/src/schemas/work-schedule-assignment.ts` | `saveDepartmentWorkScheduleSchema`, `savePersonaWorkScheduleSchema`, `WorkScheduleAssignments` |
| `server/src/modules/work-time/` | Модуль: графики, календарь, отсутствия, назначения, `WorkScheduleResolver` |
