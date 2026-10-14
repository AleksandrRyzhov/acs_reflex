import { describe, expect, it } from 'bun:test';
import { FIXED_RU_HOLIDAYS, fixedHolidayDate, type HolidayInfo } from './holidays';
import { planDay, type WorkDayDefinition, type WorkScheduleDefinition } from './schedule';

const off = (dayIndex: number): WorkDayDefinition => ({
  dayIndex,
  isWorking: false,
  startMinute: null,
  durationMinutes: null,
  breakMinutes: 0,
});

const shift = (dayIndex: number, startMinute: number, durationMinutes: number, breakMinutes = 0): WorkDayDefinition => ({
  dayIndex,
  isWorking: true,
  startMinute,
  durationMinutes,
  breakMinutes,
});

const base = {
  lateToleranceMinutes: 0,
  earlyToleranceMinutes: 0,
  calculation: 'firstLast',
  respectHolidays: false,
} as const;

/** Пн 08:00 на 8 ч, Вт–Пт 09:00 на 9 ч с часовым перерывом; Сб, Вс — выходные. */
const fiveDay: WorkScheduleDefinition = {
  ...base,
  kind: 'weekly',
  cycleLength: null,
  cycleAnchor: null,
  days: [shift(1, 480, 480, 30)].concat([2, 3, 4, 5].map((index) => shift(index, 540, 540, 60)), [off(6), off(7)]),
};

/** «Сутки через трое» с 08:00, опорная дата 2026-12-31 — 1 января выходной цикла, 2026-12-31 — смена. */
const dayThreeOff = (respectHolidays: boolean): WorkScheduleDefinition => ({
  ...base,
  kind: 'cycle',
  cycleLength: 4,
  cycleAnchor: '2026-12-31',
  respectHolidays,
  days: [shift(1, 480, 1440, 60), off(2), off(3), off(4)],
});

const holiday = (date: string): HolidayInfo => ({ date, kind: 'holiday', replacesWeekday: null });
const short = (date: string): HolidayInfo => ({ date, kind: 'short', replacesWeekday: null });
const workday = (date: string, replacesWeekday: number): HolidayInfo => ({ date, kind: 'workday', replacesWeekday });

describe('planDay — праздники и переносы', () => {
  it('пятидневка: каждый вид праздника', () => {
    // 2027-05-03 — понедельник, 2027-11-06 — суббота, 2027-11-03 — среда.
    expect(planDay(fiveDay, '2027-05-03', holiday('2027-05-03'))).toEqual({ kind: 'holiday', date: '2027-05-03' });
    // Праздник в выходной — всё равно праздник: табель покажет «праздник», а не «выходной».
    expect(planDay(fiveDay, '2027-05-09', holiday('2027-05-09'))).toEqual({ kind: 'holiday', date: '2027-05-09' });

    expect(planDay(fiveDay, '2027-11-06', workday('2027-11-06', 3))).toEqual({
      kind: 'shift',
      date: '2027-11-06',
      startMinute: 540,
      durationMinutes: 540,
      breakMinutes: 60,
    });

    expect(planDay(fiveDay, '2027-11-03', short('2027-11-03'))).toEqual({
      kind: 'shift',
      date: '2027-11-03',
      startMinute: 540,
      durationMinutes: 480,
      breakMinutes: 60,
      shortened: true,
    });
  });

  it('перенос: суббота работает как понедельник', () => {
    // 2026-10-31 — суббота; без переноса выходной.
    expect(planDay(fiveDay, '2026-10-31', null)).toEqual({ kind: 'dayOff', date: '2026-10-31' });
    expect(planDay(fiveDay, '2026-10-31', workday('2026-10-31', 1))).toEqual({
      kind: 'shift',
      date: '2026-10-31',
      startMinute: 480,
      durationMinutes: 480,
      breakMinutes: 30,
    });
    // Перенос на воскресный график — выходной: работают по графику того дня недели, каким бы он ни был.
    expect(planDay(fiveDay, '2026-10-31', workday('2026-10-31', 7)).kind).toBe('dayOff');
  });

  it('сокращённый день — на час короче, но не короче часа', () => {
    // Среда: 9 ч → 8 ч, начало то же.
    const shortened = planDay(fiveDay, '2027-11-03', short('2027-11-03'));
    expect(shortened).toMatchObject({ kind: 'shift', startMinute: 540, durationMinutes: 480, shortened: true });

    // Смена 1:30 с перерывом 40 мин → 1:00, перерыв меньше длительности.
    const tiny: WorkScheduleDefinition = { ...fiveDay, days: [1, 2, 3, 4, 5].map((i) => shift(i, 540, 90, 40)).concat([off(6), off(7)]) };
    expect(planDay(tiny, '2027-11-03', short('2027-11-03'))).toMatchObject({ durationMinutes: 60, breakMinutes: 40 });
    // Смена 45 мин не удлиняется до часа; перерыв ужимается до «меньше длительности».
    const tinier: WorkScheduleDefinition = { ...fiveDay, days: [1, 2, 3, 4, 5].map((i) => shift(i, 540, 45, 0)).concat([off(6), off(7)]) };
    expect(planDay(tinier, '2027-11-03', short('2027-11-03'))).toMatchObject({ durationMinutes: 45, breakMinutes: 0 });
    const longBreak: WorkScheduleDefinition = { ...fiveDay, days: [1, 2, 3, 4, 5].map((i) => shift(i, 540, 100, 90)).concat([off(6), off(7)]) };
    expect(planDay(longBreak, '2027-11-03', short('2027-11-03'))).toMatchObject({ durationMinutes: 60, breakMinutes: 59 });

    // Свободный график: норма тоже короче.
    const flexible: WorkScheduleDefinition = {
      ...fiveDay,
      kind: 'flexible',
      days: [1, 2, 3, 4, 5]
        .map((index): WorkDayDefinition => ({ dayIndex: index, isWorking: true, startMinute: null, durationMinutes: 480, breakMinutes: 30 }))
        .concat([off(6), off(7)]),
    };
    expect(planDay(flexible, '2027-11-03', short('2027-11-03'))).toEqual({
      kind: 'norm',
      date: '2027-11-03',
      normMinutes: 420,
      breakMinutes: 30,
      shortened: true,
    });
    expect(planDay(flexible, '2027-05-03', holiday('2027-05-03')).kind).toBe('holiday');

    // Предпраздничная суббота-выходной так и остаётся выходным.
    expect(planDay(fiveDay, '2027-11-06', short('2027-11-06'))).toEqual({ kind: 'dayOff', date: '2027-11-06' });
  });

  it('цикл без respectHolidays — праздники не действуют', () => {
    const guard = dayThreeOff(false);

    expect(planDay(guard, '2026-12-31', short('2026-12-31'))).toEqual({
      kind: 'shift',
      date: '2026-12-31',
      startMinute: 480,
      durationMinutes: 1440,
      breakMinutes: 60,
    });
    // 2027-01-04 — день 1 цикла: охрана работает и в праздник.
    expect(planDay(guard, '2027-01-04', holiday('2027-01-04')).kind).toBe('shift');
  });

  it('цикл с respectHolidays — праздник и сокращённый день действуют, перенос нет', () => {
    const guard = dayThreeOff(true);

    expect(planDay(guard, '2027-01-04', holiday('2027-01-04'))).toEqual({ kind: 'holiday', date: '2027-01-04' });
    expect(planDay(guard, '2026-12-31', short('2026-12-31'))).toEqual({
      kind: 'shift',
      date: '2026-12-31',
      startMinute: 480,
      durationMinutes: 1380,
      breakMinutes: 60,
      shortened: true,
    });
    // Перенос у цикла не действует: 2027-01-02 — день 3 цикла, выходной, а не «как понедельник».
    expect(planDay(guard, '2027-01-02', workday('2027-01-02', 1))).toEqual({ kind: 'dayOff', date: '2027-01-02' });
    expect(planDay(guard, '2027-01-08', workday('2027-01-08', 3)).kind).toBe('shift');
  });

  it('фиксированные праздники — даты года', () => {
    expect(FIXED_RU_HOLIDAYS.map((monthDay) => fixedHolidayDate(2027, monthDay))).toEqual([
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-02-23',
      '2027-03-08',
      '2027-05-01',
      '2027-05-09',
      '2027-06-12',
      '2027-11-04',
    ]);
  });
});
