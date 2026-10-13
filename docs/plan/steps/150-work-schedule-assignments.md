# Шаг 150. Назначение графиков подразделениям и сотрудникам — с даты

**Этап:** 4, фаза R · **Зависит от:** [149] · **Тип:** серверный + shared

## Цель

График назначается подразделению (действует на всех в нём и во вложенных) и, при необходимости, лично сотруднику —
**с даты**, с историей. Закрытые месяцы табеля смена графика не переписывает.

Прочитай: [ADR-0031](../../adr/0031-work-time-accounting.md), п. 4.

## 1. Таблицы

`department_work_schedules`, `persona_work_schedules` — по модели данных этапа. FK на `work_schedules` —
`Restrict`: удаление используемого графика теперь отказ — допиши в `WorkSchedulesService.delete` предварительную
проверку (сколько подразделений и сотрудников) и перехват `P2003` вокруг транзакции → `workSchedule.inUse` со
счётчиками в `params`.

## 2. Правило «какой график на дату» — `shared/src/work-time/assignments.ts`

```ts
export interface DatedAssignment { readonly validFrom: string; readonly workScheduleId: string | null }
/**
 * Persona's row with the latest validFrom ≤ date wins (null = «as the department»);
 * then the nearest department up the tree that has a row ≤ date; then no schedule.
 * `departmentChain` — the persona's current department first, then its ancestors up to the root.
 */
export function scheduleOnDate(
  date: string,
  personaRows: readonly DatedAssignment[],
  departmentChain: readonly (readonly DatedAssignment[])[],
): { workScheduleId: string | null; source: 'persona' | 'department' | 'none'; departmentIndex?: number }
```

Чистая функция; строки могут прийти в любом порядке.

## 3. Сервер

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /departments/:id/work-schedules` | `workTime.view` | — | `{ history: Row[], effective: Effective }` |
| `PUT /departments/:id/work-schedules` | `workTime.manage` | `{ validFrom, workScheduleId }` | то же |
| `DELETE /departments/:id/work-schedules/:validFrom` | `workTime.manage` | — | то же |
| `GET /personas/:id/work-schedules` | `workTime.view` | — | `{ history, effective }` |
| `PUT /personas/:id/work-schedules` | `workTime.manage` | `{ validFrom, workScheduleId: string \| null }` | то же |
| `DELETE /personas/:id/work-schedules/:validFrom` | `workTime.manage` | — | то же |

- `effective` — что действует **сегодня** и откуда: `{ workScheduleId, name, source: 'persona' | 'department' |
  'none', departmentName? }` («по подразделению «Склад»»).
- **Закрытый месяц:** `validFrom` раньше первого числа текущего месяца (местная дата — `localDateString`) →
  `workScheduleAssignment.closedMonth` (`fieldErrors.validFrom`, в шаблоне — с какой даты можно).
- `PUT` с уже существующей `validFrom` — замена строки (одна строка на дату).
- `DELETE` — только строка с `validFrom > сегодня` (ещё не вступила); иначе `workScheduleAssignment.alreadyActive`.
  Отменить действующий график = назначить другой с сегодняшнего дня.
- Сотрудник мягко удалён — 404 (через `PersonasRepository`).
- Аудит: `workScheduleAssignment.saved/deleted` с целью — сотрудник или подразделение, в `params` — имя графика и
  дата. SSE → ключи сотрудника и подразделения.

### `WorkScheduleResolver` (для отчётов шагов 153–156)

`modules/work-time/work-schedule-resolver.ts`:

```ts
/** For each persona and each date of [from, to] — the schedule definition (or null) with holidays. */
resolve(db: PrismaLike, personaIds: readonly string[], from: string, to: string): Promise<Map<string, readonly ResolvedDay[]>>
// ResolvedDay = { date, workScheduleId: string | null, planned: PlannedDay | { kind: 'noSchedule' } }
```

- Загрузка — **фиксированным числом запросов**, не на сотрудника: подразделения целиком (одно дерево, сотни строк),
  строки назначений нужных сотрудников и всех подразделений их цепочек, графики с днями, праздники периода.
  Сотрудники — через `PersonasRepository` (текущее подразделение).
- Дальше — в памяти: `scheduleOnDate` → `planDay(schedule, date, holiday)`.

## Тесты

- `assignments.spec.ts` (shared), по имени: «строка сотрудника важнее подразделения»; «строка сотрудника с null
  возвращает к подразделению»; «ближайшее подразделение вверх по дереву»; «будущая строка ещё не действует»; «нет
  ничего — none»; «порядок строк не важен».
- `work-schedule-assignments.e2e.spec.ts`: «права»; «закрытый месяц — 400 с fieldErrors.validFrom»; «1-е число
  текущего месяца — можно»; «удаление будущей строки — можно, действующей — 409»; «effective с источником»;
  «удаление используемого графика — 409 workSchedule.inUse со счётчиками».
- `work-schedule-resolver.integration.spec.ts`: два подразделения, личное назначение с середины месяца, праздник —
  проверка дней; **число запросов не растёт с числом сотрудников** (счётчик запросов через `$on('query')` или
  обёртку — 10 и 200 сотрудников дают одинаковое число).

## Ограничения

- Подразделение сотрудника на прошлую дату не хранится — берётся текущее (ADR-0031, «Последствия»).
- UI — шаг 152.

## После

- `docs/modules/work-time.md` — назначения, правило даты, закрытый месяц; `docs/modules/personas.md`,
  `docs/modules/directories.md` — новые маршруты у сотрудника и подразделения.
- `[x]` в PROGRESS, заметка, коммит.
