# Шаг 153. Расчёт дня: `computeAttendance`

**Этап:** 4, фаза R · **Зависит от:** [150] · **Тип:** shared, чистая логика (без БД, без UI)

## Цель

Одна функция переводит «проходы сотрудника + график + праздники + отсутствия» в строки дней табеля: статус, первый
вход, последний выход, отработано, опоздание, ранний уход, недоработка, переработка, отметки. На ней стоят табель,
опоздания и нарушения (шаги 154–156). Ошибка здесь — неверная зарплата, поэтому шаг — только функция и очень много
тестов.

Прочитай: [ADR-0031](../../adr/0031-work-time-accounting.md), п. 2, 6, 7 — **правила расчёта там, здесь они
уточнены до кода**.

## Файлы

`packages/shared/src/work-time/attendance.ts`, `attendance.spec.ts`; время — `shared/src/time/zoned.ts` (шаг 141),
допиши `zonedInstant(date, minuteOfDay, timeZone): Date` и `zonedMinuteOfDay(instant, timeZone)`.

## Интерфейс

```ts
export interface AttendanceMove {
  readonly at: string;              // ISO-момент; только состоявшиеся проходы С направлением, по возрастанию
  readonly from: number | null;     // зона или null — снаружи
  readonly to: number | null;
}
export interface AttendanceDayPlan {
  readonly date: string;            // ГГГГ-ММ-ДД, дни периода подряд
  readonly planned: PlannedDay | { readonly kind: 'noSchedule'; readonly date: string };
  readonly rules: { calculation: WorkCalculation; lateToleranceMinutes: number; earlyToleranceMinutes: number } | null;
}
export interface AttendanceInput {
  readonly timeZone: string;
  readonly now: Date;
  readonly days: readonly AttendanceDayPlan[];
  /** С запасом: от 00:00 дня ДО первого дня периода до 06:00 дня ПОСЛЕ последнего + длительность смены. */
  readonly moves: readonly AttendanceMove[];
  readonly absences: readonly { kind: AbsenceKind; dateFrom: string; dateTo: string }[];
}
export type AttendanceStatus =
  | 'worked' | 'absent' | 'absence' | 'dayOff' | 'holiday' | 'noSchedule' | 'pending' | 'future';
export interface AttendanceDay {
  readonly date: string;
  readonly status: AttendanceStatus;
  readonly absenceKind: AbsenceKind | null;
  readonly firstIn: string | null;
  readonly lastOut: string | null;
  readonly workedMinutes: number | null;   // null — неизвестно (нет выхода) или не работал
  readonly plannedMinutes: number | null;
  readonly lateMinutes: number;            // 0 — не опоздал (или в пределах допуска)
  readonly earlyLeaveMinutes: number;
  readonly undertimeMinutes: number;
  readonly overtimeMinutes: number;
  readonly flags: {
    readonly noExit: boolean;              // после последнего входа выхода не было
    readonly noEntry: boolean;             // первый проход окна — не вход снаружи (вошёл мимо размеченных дверей)
    readonly anomalies: number;            // только «intervals»: вход при «внутри», выход при «снаружи»
    readonly workedOnDayOff: boolean;      // проходы в выходной/праздник/без плана смены
    readonly workedDuringAbsence: boolean;
    readonly insideNow: boolean;           // сегодня, окно не кончилось, человек внутри
  };
}
export function computeAttendance(input: AttendanceInput): AttendanceDay[];
export function summarizeAttendance(days: readonly AttendanceDay[]): AttendanceSummary;
```

`AttendanceSummary`: отработано дней и минут, норма минут, опозданий (число и минуты), ранних уходов (число и
минуты), прогулов, дней отсутствия по видам, недоработка, переработка, дней с `noExit`.

## Правила (каждое — тест)

**Константы:** `EARLY_ARRIVAL_WINDOW = 240` мин до начала смены, `LATE_DEPARTURE_WINDOW = 360` мин после конца,
`BREAK_DEDUCT_AFTER = 240` мин (перерыв вычитается, только если человек пробыл не меньше 4 ч — короче перерыва
не бывает по ТК).

1. **Окна.** Смена даты D: `[начало − 240, конец + 360)` в местном времени (конец может быть 08:00 следующего дня).
   Проход попадает в окно смены, если в нём лежит; лежит в двух окнах — достаётся смене, **к интервалу** которой
   (начало–конец) он ближе. Проходы вне всех окон смен — в местные сутки своего дня (`00:00–24:00`), если у этого
   дня смены нет. Проходы вне окон и в сутках дня, у которого смена есть, — игнорируются (не выдумываем).
2. **Смысл прохода.** Вход на объект — `from = null, to ≠ null`; выход — `from ≠ null, to = null`; переход между
   зонами — оба заданы (человек внутри).
3. **firstIn** — первый проход окна с `to ≠ null`. Если это не вход снаружи — `noEntry = true`.
4. **lastOut** — последний выход окна. Если после него есть проход с `to ≠ null` — `noExit = true`, `lastOut = null`.
   Входы без единого выхода — тоже `noExit`.
5. **Отработано, `firstLast`:** `lastOut − firstIn`; если ≥ 240 мин — минус перерыв плана (у дня без плана — 0).
   `noExit` → `null`.
6. **Отработано, `intervals`:** сумма интервалов «внутри» (вход/переход открывают, выход закрывает); вход при уже
   открытом — `anomalies + 1`, интервал продолжается; выход при закрытом — `anomalies + 1`, игнорируется. Открытый в
   конце окна интервал — `noExit`, `workedMinutes = null`. Перерыв — как в п. 5 по сумме.
7. **Опоздание:** смена с началом, `firstIn` задан, `firstIn − начало > допуск` → полные минуты `firstIn − начало`
   (допуск **не** вычитается). Вход раньше начала — 0. У `flexible` и без плана — 0.
8. **Ранний уход:** `lastOut` задан (не `noExit`), `конец − lastOut > допуск` → полные минуты. У сокращённого дня конец
   уже короче (шаг 149).
9. **Норма** (`plannedMinutes`): смена — длительность − перерыв; `flexible` — норма − перерыв; выходной, праздник,
   без графика — `null`.
10. **Недоработка / переработка:** только если `workedMinutes` и `plannedMinutes` заданы: `max(0, план − факт)` /
    `max(0, факт − план)`.
11. **Статус** (по порядку, первое подошедшее):
    1. дата позже сегодняшней (местной) — `future`;
    2. дату покрывает отсутствие — `absence` + `absenceKind`; проходы есть → времена считаются,
       `workedDuringAbsence = true`;
    3. запланирована смена/норма: проходы окна есть → `worked`; нет и окно ещё не кончилось (`now` < конца окна) —
       `pending`; нет и окно кончилось — `absent`;
    4. праздник / выходной: проходы есть → `worked` + `workedOnDayOff`; нет — `holiday` / `dayOff`;
    5. без графика: проходы есть → `worked` (норма `null`, опозданий нет); нет — `noSchedule`.
12. **Сегодня:** окно не кончилось и человек внутри (последний проход окна с `to ≠ null`) — `insideNow = true`,
    `noExit = false` (он ещё не ушёл), `workedMinutes = null`, ранний уход не считается.
13. **Время** — только через `zoned.ts`; в функции нет `getHours()`, `getDate()`, `toISOString().slice(0, 10)`.

## Тесты (`attendance.spec.ts`), по имени

Пятидневка 09:00–18:00, перерыв 60, допуски 5/5, пояс `Europe/Moscow`, если не сказано иное:

- «вход 08:55, выход 18:05 — отработано 8:10, без опозданий»;
- «вход 09:04 — в допуске, опоздания нет»; «вход 09:07 — опоздание 7 мин»;
- «выход 17:30 — ранний уход 30 мин»; «выход 17:57 — в допуске»;
- «пробыл 3 ч — перерыв не вычитается»;
- «вход без выхода — noExit, отработано неизвестно, опоздание считается, ранний уход — нет»;
- «вышел на обед и вернулся: firstLast — по первому и последнему; intervals — сумма двух интервалов»;
- «intervals: двойной вход — аномалия, интервал продолжается»; «выход без входа — аномалия»;
- «первый проход дня — переход между зонами — noEntry»;
- «рабочий день без проходов, окно прошло — прогул»; «сегодня до конца окна без проходов — pending»;
- «отпуск — absence с видом; проходы в отпуске — workedDuringAbsence»;
- «проходы в субботу — worked + workedOnDayOff, норма null»;
- «праздник без проходов — holiday»; «сокращённый день — ранний уход от нового конца»;
- «ночная смена 20:00–08:00: вход 19:50 вторника, выход 08:10 среды — одна строка вторника, отработано 12:20 − перерыв»;
- «сутки через трое: смена 08:00–08:00, вход 07:58, выход 08:03 следующего дня»;
- «проход в окнах двух смен (2/2 с 08:00 и 20:00) достаётся ближайшей»;
- «проход вне окон в день со сменой — игнорируется»;
- «будущая дата — future, ничего не считается»;
- «сегодня, человек внутри — insideNow»;
- «свободный график 8 ч: опозданий нет, недоработка считается»;
- «без графика: проходы — worked без нормы»;
- «одинаковый результат при TZ машины Asia/Vladivostok и UTC» (функция не зависит от пояса процесса);
- `summarizeAttendance` — суммы по набору дней из тестов выше.

## Готово, когда

- `bun run test` зелёный, `typecheck` — да; покрытие веток `attendance.ts` — все правила 1–13 имеют тест (перечисли в
  progress-log номер правила → имя теста).

## Ограничения

- Только чистая функция: без Prisma, без Nest, без `Date.now()` внутри (время — параметр `now`).
- Правила не «улучшать» — меняются через ADR-0031 и заказчика.

## После

- `docs/modules/work-time.md` — раздел «Расчёт дня» со ссылкой на правила ADR и константы.
- `[x]` в PROGRESS, заметка, коммит.
