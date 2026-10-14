import { afterEach, describe, expect, it } from 'bun:test';
import {
  computeAttendance,
  summarizeAttendance,
  type AttendanceDay,
  type AttendanceDayPlan,
  type AttendanceInput,
  type AttendanceMove,
} from './attendance';
import type { HolidayInfo } from './holidays';
import { planDay, type WorkCalculation, type WorkDayDefinition, type WorkScheduleDefinition } from './schedule';

const TZ = 'Europe/Moscow';

/** Момент московского времени — фиксированным смещением, мимо `zoned.ts`: проверка независимая. */
const msk = (date: string, time: string) => new Date(`${date}T${time}:00+03:00`).toISOString();

const enter = (date: string, time: string, zone = 1): AttendanceMove => ({ at: msk(date, time), from: null, to: zone });
const exit = (date: string, time: string, zone = 1): AttendanceMove => ({ at: msk(date, time), from: zone, to: null });
const pass = (date: string, time: string, from = 1, to = 2): AttendanceMove => ({ at: msk(date, time), from, to });

const shiftDay = (dayIndex: number, startMinute: number, durationMinutes: number, breakMinutes: number): WorkDayDefinition => ({
  dayIndex,
  isWorking: true,
  startMinute,
  durationMinutes,
  breakMinutes,
});
const offDay = (dayIndex: number): WorkDayDefinition => ({
  dayIndex,
  isWorking: false,
  startMinute: null,
  durationMinutes: null,
  breakMinutes: 0,
});

const weekly = (days: WorkDayDefinition[], calculation: WorkCalculation = 'firstLast'): WorkScheduleDefinition => ({
  kind: 'weekly',
  cycleLength: null,
  cycleAnchor: null,
  lateToleranceMinutes: 5,
  earlyToleranceMinutes: 5,
  calculation,
  respectHolidays: true,
  days,
});

/** Пятидневка 09:00–18:00, перерыв 60, допуски 5/5. */
const fiveDay = (calculation: WorkCalculation = 'firstLast') =>
  weekly([1, 2, 3, 4, 5].map((index) => shiftDay(index, 540, 540, 60)).concat([offDay(6), offDay(7)]), calculation);

const rulesOf = (schedule: WorkScheduleDefinition) => ({
  calculation: schedule.calculation,
  lateToleranceMinutes: schedule.lateToleranceMinutes,
  earlyToleranceMinutes: schedule.earlyToleranceMinutes,
});

/** День периода по графику (с записью календаря или без). */
const day = (schedule: WorkScheduleDefinition, date: string, holiday: HolidayInfo | null = null): AttendanceDayPlan => ({
  date,
  planned: planDay(schedule, date, holiday),
  rules: rulesOf(schedule),
});

const noSchedule = (date: string): AttendanceDayPlan => ({ date, planned: { kind: 'noSchedule', date }, rules: null });

/** «Сейчас» по умолчанию — давно после всех окон. */
const LATER = new Date('2027-01-01T00:00:00Z');

const run = (days: AttendanceDayPlan[], moves: AttendanceMove[], extra: Partial<AttendanceInput> = {}) =>
  computeAttendance({ timeZone: TZ, now: LATER, days, moves, absences: [], ...extra });

/** Один день — одна строка. */
const one = (plan: AttendanceDayPlan, moves: AttendanceMove[], extra: Partial<AttendanceInput> = {}): AttendanceDay => {
  const [result] = run([plan], moves, extra);
  return result!;
};

// 2026-10-12 — понедельник; 13 — вторник; 14 — среда; 17 — суббота; 18 — воскресенье.
const MON = '2026-10-12';
const TUE = '2026-10-13';
const WED = '2026-10-14';
const SAT = '2026-10-17';

describe('computeAttendance — пятидневка 09:00–18:00', () => {
  it('вход 08:55, выход 18:05 — отработано 8:10, без опозданий', () => {
    const result = one(day(fiveDay(), MON), [enter(MON, '08:55'), exit(MON, '18:05')]);
    expect(result).toMatchObject({
      status: 'worked',
      firstIn: msk(MON, '08:55'),
      lastOut: msk(MON, '18:05'),
      workedMinutes: 490,
      plannedMinutes: 480,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 10,
    });
    expect(result.flags).toEqual({
      noExit: false,
      noEntry: false,
      anomalies: 0,
      workedOnDayOff: false,
      workedDuringAbsence: false,
      insideNow: false,
    });
  });

  it('вход 09:04 — в допуске, опоздания нет', () => {
    expect(one(day(fiveDay(), MON), [enter(MON, '09:04'), exit(MON, '18:00')]).lateMinutes).toBe(0);
    // Ровно допуск — тоже не опоздание: нужно «больше допуска».
    expect(one(day(fiveDay(), MON), [enter(MON, '09:05'), exit(MON, '18:00')]).lateMinutes).toBe(0);
  });

  it('вход 09:07 — опоздание 7 мин', () => {
    const result = one(day(fiveDay(), MON), [enter(MON, '09:07'), exit(MON, '18:00')]);
    // Допуск не вычитается: 7, а не 2.
    expect(result.lateMinutes).toBe(7);
    expect(result.workedMinutes).toBe(473);
    expect(result.undertimeMinutes).toBe(7);
  });

  it('выход 17:30 — ранний уход 30 мин', () => {
    const result = one(day(fiveDay(), MON), [enter(MON, '09:00'), exit(MON, '17:30')]);
    expect(result.earlyLeaveMinutes).toBe(30);
    expect(result.undertimeMinutes).toBe(30);
  });

  it('выход 17:57 — в допуске', () => {
    expect(one(day(fiveDay(), MON), [enter(MON, '09:00'), exit(MON, '17:57')]).earlyLeaveMinutes).toBe(0);
  });

  it('пробыл 3 ч — перерыв не вычитается', () => {
    expect(one(day(fiveDay(), MON), [enter(MON, '10:00'), exit(MON, '13:00')]).workedMinutes).toBe(180);
    // Ровно 4 ч — уже вычитается.
    expect(one(day(fiveDay(), MON), [enter(MON, '10:00'), exit(MON, '14:00')]).workedMinutes).toBe(180);
    expect(one(day(fiveDay(), MON), [enter(MON, '10:00'), exit(MON, '13:59')]).workedMinutes).toBe(239);
  });

  it('вход без выхода — noExit, отработано неизвестно, опоздание считается, ранний уход — нет', () => {
    const result = one(day(fiveDay(), MON), [enter(MON, '09:10')]);
    expect(result).toMatchObject({
      status: 'worked',
      firstIn: msk(MON, '09:10'),
      lastOut: null,
      workedMinutes: null,
      lateMinutes: 10,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
    });
    expect(result.flags.noExit).toBe(true);
    expect(result.flags.insideNow).toBe(false);

    // Вышел на обед и не отметил возвращение выходом: после последнего выхода — вход.
    const lunch = one(day(fiveDay(), MON), [enter(MON, '09:00'), exit(MON, '13:00'), enter(MON, '14:00')]);
    expect(lunch.flags.noExit).toBe(true);
    expect(lunch.lastOut).toBeNull();
    expect(lunch.workedMinutes).toBeNull();
  });

  it('вышел на обед и вернулся: firstLast — по первому и последнему; intervals — сумма двух интервалов', () => {
    const moves = [enter(MON, '08:55'), exit(MON, '13:00'), enter(MON, '14:30'), exit(MON, '18:05')];
    // 08:55–18:05 = 550 − 60.
    expect(one(day(fiveDay('firstLast'), MON), moves).workedMinutes).toBe(490);
    // 245 + 215 = 460 − 60.
    const intervals = one(day(fiveDay('intervals'), MON), moves);
    expect(intervals.workedMinutes).toBe(400);
    expect(intervals.undertimeMinutes).toBe(80);
    expect(intervals.flags.anomalies).toBe(0);
  });

  it('intervals: двойной вход — аномалия, интервал продолжается', () => {
    const result = one(day(fiveDay('intervals'), MON), [enter(MON, '09:00'), enter(MON, '12:00'), exit(MON, '18:00')]);
    expect(result.flags.anomalies).toBe(1);
    expect(result.workedMinutes).toBe(480);
  });

  it('выход без входа — аномалия', () => {
    const result = one(day(fiveDay('intervals'), MON), [enter(MON, '09:00'), exit(MON, '13:00'), exit(MON, '18:00')]);
    expect(result.flags.anomalies).toBe(1);
    // Интервал 09:00–13:00 = 240 − 60; второй выход времени не добавляет.
    expect(result.workedMinutes).toBe(180);
    expect(result.lastOut).toBe(msk(MON, '18:00'));
    // Переход между зонами внутри — не аномалия.
    const transfer = one(day(fiveDay('intervals'), MON), [enter(MON, '09:00'), pass(MON, '12:00'), exit(MON, '18:00', 2)]);
    expect(transfer.flags.anomalies).toBe(0);
    expect(transfer.workedMinutes).toBe(480);
  });

  it('первый проход дня — переход между зонами — noEntry', () => {
    const result = one(day(fiveDay(), MON), [pass(MON, '09:00'), exit(MON, '18:00', 2)]);
    expect(result.flags.noEntry).toBe(true);
    expect(result.firstIn).toBe(msk(MON, '09:00'));
    expect(result.workedMinutes).toBe(480);
    // Только выход — вошёл мимо размеченных дверей; первого входа нет, отработано неизвестно.
    const onlyExit = one(day(fiveDay(), MON), [exit(MON, '18:00')]);
    expect(onlyExit.flags.noEntry).toBe(true);
    expect(onlyExit.firstIn).toBeNull();
    expect(onlyExit.workedMinutes).toBeNull();
    expect(onlyExit.status).toBe('worked');
  });

  it('рабочий день без проходов, окно прошло — прогул', () => {
    const result = one(day(fiveDay(), MON), []);
    expect(result).toMatchObject({ status: 'absent', plannedMinutes: 480, workedMinutes: null, undertimeMinutes: 0 });
    // Окно кончается в 24:00 (18:00 + 6 ч): ровно в полночь — уже прогул.
    expect(one(day(fiveDay(), MON), [], { now: new Date(msk(TUE, '00:00')) }).status).toBe('absent');
  });

  it('сегодня до конца окна без проходов — pending', () => {
    expect(one(day(fiveDay(), MON), [], { now: new Date(msk(MON, '10:00')) }).status).toBe('pending');
    expect(one(day(fiveDay(), MON), [], { now: new Date(msk(MON, '23:59')) }).status).toBe('pending');
  });

  it('отпуск — absence с видом; проходы в отпуске — workedDuringAbsence', () => {
    const [mon, tue] = run([day(fiveDay(), MON), day(fiveDay(), TUE)], [enter(TUE, '10:00'), exit(TUE, '11:00')], {
      absences: [{ kind: 'vacation', dateFrom: MON, dateTo: TUE }],
    });
    expect(mon).toMatchObject({ status: 'absence', absenceKind: 'vacation', plannedMinutes: null, workedMinutes: null });
    expect(mon!.flags.workedDuringAbsence).toBe(false);
    // Решение заказчика: в отпуске — только времена, без нормы, опозданий и недоработки.
    expect(tue).toMatchObject({
      status: 'absence',
      absenceKind: 'vacation',
      firstIn: msk(TUE, '10:00'),
      lastOut: msk(TUE, '11:00'),
      workedMinutes: 60,
      plannedMinutes: null,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
    });
    expect(tue!.flags.workedDuringAbsence).toBe(true);
  });

  it('проходы в субботу — worked + workedOnDayOff, норма null', () => {
    const result = one(day(fiveDay(), SAT), [enter(SAT, '10:00'), exit(SAT, '15:00')]);
    expect(result).toMatchObject({ status: 'worked', plannedMinutes: null, workedMinutes: 300, overtimeMinutes: 0 });
    expect(result.flags.workedOnDayOff).toBe(true);
    expect(one(day(fiveDay(), SAT), []).status).toBe('dayOff');
  });

  it('праздник без проходов — holiday', () => {
    const holiday: HolidayInfo = { date: '2026-11-04', kind: 'holiday', replacesWeekday: null };
    const result = one(day(fiveDay(), '2026-11-04', holiday), []);
    expect(result).toMatchObject({ status: 'holiday', plannedMinutes: null });
    const worked = one(day(fiveDay(), '2026-11-04', holiday), [enter('2026-11-04', '10:00'), exit('2026-11-04', '12:00')]);
    expect(worked.status).toBe('worked');
    expect(worked.flags.workedOnDayOff).toBe(true);
  });

  it('сокращённый день — ранний уход от нового конца', () => {
    const short: HolidayInfo = { date: '2026-11-03', kind: 'short', replacesWeekday: null };
    const plan = day(fiveDay(), '2026-11-03', short);
    // Конец — 17:00, норма 480 − 60.
    const onTime = one(plan, [enter('2026-11-03', '09:00'), exit('2026-11-03', '17:00')]);
    expect(onTime).toMatchObject({ earlyLeaveMinutes: 0, plannedMinutes: 420, workedMinutes: 420, undertimeMinutes: 0 });
    expect(one(plan, [enter('2026-11-03', '09:00'), exit('2026-11-03', '16:50')]).earlyLeaveMinutes).toBe(10);
  });
});

describe('computeAttendance — смены через полночь и окна', () => {
  it('ночная смена 20:00–08:00: вход 19:50 вторника, выход 08:10 среды — одна строка вторника, отработано 12:20 − перерыв', () => {
    const night = weekly([1, 2, 3, 4, 5, 6, 7].map((index) => shiftDay(index, 1200, 720, 60)));
    const [tue, wed] = run([day(night, TUE), day(night, WED)], [enter(TUE, '19:50'), exit(WED, '08:10')]);
    expect(tue).toMatchObject({
      status: 'worked',
      firstIn: msk(TUE, '19:50'),
      lastOut: msk(WED, '08:10'),
      workedMinutes: 740 - 60,
      plannedMinutes: 660,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
    });
    expect(wed).toMatchObject({ status: 'absent', firstIn: null, lastOut: null });
  });

  it('сутки через трое: смена 08:00–08:00, вход 07:58, выход 08:03 следующего дня', () => {
    const duty: WorkScheduleDefinition = {
      ...fiveDay(),
      kind: 'cycle',
      cycleLength: 4,
      cycleAnchor: MON,
      respectHolidays: false,
      days: [shiftDay(1, 480, 1440, 120), offDay(2), offDay(3), offDay(4)],
    };
    const [mon, tue] = run([day(duty, MON), day(duty, TUE)], [enter(MON, '07:58'), exit(TUE, '08:03')]);
    expect(mon).toMatchObject({
      status: 'worked',
      firstIn: msk(MON, '07:58'),
      lastOut: msk(TUE, '08:03'),
      workedMinutes: 1445 - 120,
      plannedMinutes: 1320,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 5,
    });
    // Выход 08:03 — в окне смены понедельника, а не проход в выходной вторника.
    expect(tue).toMatchObject({ status: 'dayOff', firstIn: null });
    expect(tue!.flags.workedOnDayOff).toBe(false);
  });

  it('проход в окнах двух смен (2/2 с 08:00 и 20:00) достаётся ближайшей', () => {
    const rules = { calculation: 'firstLast', lateToleranceMinutes: 5, earlyToleranceMinutes: 5 } as const;
    const plan = (date: string, startMinute: number): AttendanceDayPlan => ({
      date,
      planned: { kind: 'shift', date, startMinute, durationMinutes: 720, breakMinutes: 0 },
      rules,
    });
    // Ночь понедельника 20:00–08:00, день вторника 08:00–20:00: окна пересекаются с 04:00 до 14:00 вторника.
    const [mon, tue] = run(
      [plan(MON, 1200), plan(TUE, 480)],
      [enter(MON, '19:50'), exit(TUE, '05:00'), enter(TUE, '10:00'), exit(TUE, '20:00')],
    );
    // 05:00 — внутри ночной смены (0) против 3 ч до дневной.
    expect(mon).toMatchObject({ lastOut: msk(TUE, '05:00'), earlyLeaveMinutes: 180 });
    // 10:00 — внутри дневной (0) против 2 ч после ночной.
    expect(tue).toMatchObject({ firstIn: msk(TUE, '10:00'), lateMinutes: 120, lastOut: msk(TUE, '20:00') });
  });

  it('проход вне окон в день со сменой — игнорируется', () => {
    // Окно понедельника — 05:00–24:00; 03:00–03:30 вне его, а смена у дня есть.
    const result = one(day(fiveDay(), MON), [enter(MON, '03:00'), exit(MON, '03:30')]);
    expect(result).toMatchObject({ status: 'absent', firstIn: null, lastOut: null });
    // У выходного те же проходы идут в его сутки.
    const sat = one(day(fiveDay(), SAT), [enter(SAT, '03:00'), exit(SAT, '03:30')]);
    expect(sat).toMatchObject({ status: 'worked', workedMinutes: 30 });
  });

  it('будущая дата — future, ничего не считается', () => {
    const [mon, tue] = run([day(fiveDay(), MON), day(fiveDay(), TUE)], [enter(MON, '09:00')], {
      now: new Date(msk(MON, '12:00')),
    });
    expect(mon!.status).toBe('worked');
    expect(tue).toEqual({
      date: TUE,
      status: 'future',
      absenceKind: null,
      firstIn: null,
      lastOut: null,
      workedMinutes: null,
      plannedMinutes: null,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
      flags: { noExit: false, noEntry: false, anomalies: 0, workedOnDayOff: false, workedDuringAbsence: false, insideNow: false },
    });
  });

  it('сегодня, человек внутри — insideNow', () => {
    const now = new Date(msk(MON, '12:00'));
    const result = one(day(fiveDay(), MON), [enter(MON, '09:10')], { now });
    expect(result).toMatchObject({ status: 'worked', lateMinutes: 10, earlyLeaveMinutes: 0, workedMinutes: null, lastOut: null });
    expect(result.flags).toMatchObject({ insideNow: true, noExit: false });
    // Вышел на обед — уже не внутри; время до выхода не итог дня, но выход известен.
    const lunch = one(day(fiveDay(), MON), [enter(MON, '09:00'), exit(MON, '11:00')], { now });
    expect(lunch.flags.insideNow).toBe(false);
    expect(lunch.lastOut).toBe(msk(MON, '11:00'));
    // Последний проход — переход между зонами: всё ещё внутри.
    expect(one(day(fiveDay(), MON), [enter(MON, '09:00'), pass(MON, '11:00')], { now }).flags.insideNow).toBe(true);
  });

  it('свободный график 8 ч: опозданий нет, недоработка считается', () => {
    const flexible: WorkScheduleDefinition = {
      ...fiveDay(),
      kind: 'flexible',
      days: [1, 2, 3, 4, 5].map((index): WorkDayDefinition => ({ ...shiftDay(index, 0, 480, 60), startMinute: null })).concat([offDay(6), offDay(7)]),
    };
    const result = one(day(flexible, MON), [enter(MON, '11:00'), exit(MON, '18:00')]);
    // 420 − 60 = 360 при норме 480 − 60 = 420.
    expect(result).toMatchObject({
      status: 'worked',
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      workedMinutes: 360,
      plannedMinutes: 420,
      undertimeMinutes: 60,
    });
    expect(one(day(flexible, MON), [], { now: new Date(msk(MON, '23:00')) }).status).toBe('pending');
    expect(one(day(flexible, MON), []).status).toBe('absent');
  });

  it('без графика: проходы — worked без нормы', () => {
    const result = one(noSchedule(MON), [enter(MON, '10:00'), exit(MON, '19:00')]);
    expect(result).toMatchObject({ status: 'worked', plannedMinutes: null, workedMinutes: 540, lateMinutes: 0, overtimeMinutes: 0 });
    expect(result.flags.workedOnDayOff).toBe(false);
    expect(one(noSchedule(MON), []).status).toBe('noSchedule');
  });
});

describe('computeAttendance — пояс процесса', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it('одинаковый результат при TZ машины Asia/Vladivostok и UTC', () => {
    const night = weekly([1, 2, 3, 4, 5, 6, 7].map((index) => shiftDay(index, 1200, 720, 60)));
    const calc = () =>
      run(
        [day(fiveDay(), MON), day(night, TUE), day(fiveDay(), SAT), noSchedule('2026-10-18')],
        [
          enter(MON, '09:07'),
          exit(MON, '17:30'),
          enter(TUE, '19:50'),
          exit(WED, '08:10'),
          enter(SAT, '23:30'),
          exit('2026-10-18', '00:30'),
        ],
        { now: new Date(msk('2026-10-18', '12:00')) },
      );
    process.env.TZ = 'UTC';
    const utc = calc();
    process.env.TZ = 'Asia/Vladivostok';
    // Смена пояса подействовала — иначе тест ничего не доказывает.
    expect(new Date(2026, 9, 12, 9, 0).toISOString()).toBe('2026-10-11T23:00:00.000Z');
    expect(calc()).toEqual(utc);
    expect(utc.map((row) => [row.status, row.workedMinutes])).toEqual([
      ['worked', 443],
      ['worked', 680],
      // Проход 23:30 субботы — в сутки субботы, выход 00:30 — в сутки воскресенья.
      ['worked', null],
      ['worked', null],
    ]);
  });
});

describe('summarizeAttendance', () => {
  it('summarizeAttendance — суммы по набору дней из тестов выше', () => {
    const FRI = '2026-10-16';
    const THU = '2026-10-15';
    const days = run(
      [MON, TUE, WED, THU, FRI, SAT, '2026-10-18'].map((date) => day(fiveDay(), date)),
      [
        // Пн: опоздание 7, ранний уход 30, отработано 503 − 60.
        enter(MON, '09:07'),
        exit(MON, '17:30'),
        // Вт — прогул, Ср — отпуск. Чт — вход без выхода.
        enter(THU, '08:55'),
        // Пт: 08:55–18:05 — 490, переработка 10.
        enter(FRI, '08:55'),
        exit(FRI, '18:05'),
        // Сб: 10:00–15:00 в выходной.
        enter(SAT, '10:00'),
        exit(SAT, '15:00'),
      ],
      { absences: [{ kind: 'vacation', dateFrom: WED, dateTo: WED }] },
    );
    expect(days.map((row) => row.status)).toEqual(['worked', 'absent', 'absence', 'worked', 'worked', 'worked', 'dayOff']);
    expect(summarizeAttendance(days)).toEqual({
      workedDays: 4,
      workedMinutes: 443 + 490 + 300,
      // Пн, Вт, Чт, Пт по 480; отпуск в норму не входит.
      plannedMinutes: 4 * 480,
      lateCount: 1,
      lateMinutes: 7,
      earlyLeaveCount: 1,
      earlyLeaveMinutes: 30,
      absentDays: 1,
      absenceDays: { vacation: 1, sick: 0, businessTrip: 0, dayOff: 0, other: 0 },
      undertimeMinutes: 37,
      overtimeMinutes: 10,
      noExitDays: 1,
    });
    expect(summarizeAttendance([])).toMatchObject({ workedDays: 0, workedMinutes: 0, plannedMinutes: 0 });
  });
});

