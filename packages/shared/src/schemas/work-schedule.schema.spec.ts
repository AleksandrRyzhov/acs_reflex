import { describe, expect, it } from 'bun:test';
import type { WorkDayDefinition } from '../work-time/schedule';
import { saveWorkScheduleSchema } from './work-schedule';

const workday = (dayIndex: number) => ({
  dayIndex,
  isWorking: true,
  startMinute: 540,
  durationMinutes: 540,
  breakMinutes: 60,
});
const dayOff = (dayIndex: number) => ({
  dayIndex,
  isWorking: false,
  startMinute: null,
  durationMinutes: null,
  breakMinutes: 0,
});

const weekly = () => ({
  name: 'Пятидневка',
  kind: 'weekly',
  cycleLength: null,
  cycleAnchor: null,
  lateToleranceMinutes: 5,
  earlyToleranceMinutes: 5,
  calculation: 'firstLast',
  respectHolidays: true,
  days: [workday(1), workday(2), workday(3), workday(4), workday(5), dayOff(6), dayOff(7)],
});

const cycle = () => ({
  ...weekly(),
  name: 'Сутки через трое',
  kind: 'cycle',
  cycleLength: 4,
  cycleAnchor: '2026-10-01',
  days: [{ ...workday(1), startMinute: 480, durationMinutes: 1440, breakMinutes: 0 }, dayOff(2), dayOff(3), dayOff(4)],
});

const flexible = () => ({
  ...weekly(),
  name: 'Свободный',
  kind: 'flexible',
  days: [1, 2, 3, 4, 5].map((index): WorkDayDefinition => ({ ...workday(index), startMinute: null, durationMinutes: 480 })).concat([
    dayOff(6),
    dayOff(7),
  ]),
});

/** Пути ошибок в нотации `fieldErrors` (`days.3.startMinute`). */
function errorPaths(input: unknown): string[] {
  const result = saveWorkScheduleSchema.safeParse(input);
  if (result.success) return [];
  return result.error.issues.map((issue) => issue.path.join('.'));
}

describe('saveWorkScheduleSchema', () => {
  it('корректные графики трёх видов проходят', () => {
    expect(errorPaths(weekly())).toEqual([]);
    expect(errorPaths(cycle())).toEqual([]);
    expect(errorPaths(flexible())).toEqual([]);
  });

  it('weekly — ровно 7 дней', () => {
    expect(errorPaths({ ...weekly(), days: weekly().days.slice(0, 6) })).toEqual(['days']);
  });

  it('flexible — ровно 7 дней', () => {
    expect(errorPaths({ ...flexible(), days: [...flexible().days, dayOff(1)] })).toContain('days');
  });

  it('weekly — индексы дней 1..7', () => {
    const days = weekly().days;
    days[6] = dayOff(8);
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.6.dayIndex']);
  });

  it('день указан дважды — ошибка на повторе', () => {
    const days = weekly().days;
    days[6] = dayOff(6);
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.6.dayIndex']);
  });

  it('cycle — ровно cycleLength дней', () => {
    expect(errorPaths({ ...cycle(), cycleLength: 5 })).toEqual(['days']);
  });

  it('cycle — индексы дней 1..cycleLength', () => {
    const days = cycle().days;
    days[3] = dayOff(5);
    expect(errorPaths({ ...cycle(), days })).toEqual(['days.3.dayIndex']);
  });

  it('cycle — опорная дата задана', () => {
    expect(errorPaths({ ...cycle(), cycleAnchor: null })).toEqual(['cycleAnchor']);
  });

  it('cycle — длина цикла задана', () => {
    expect(errorPaths({ ...cycle(), cycleLength: null })).toEqual(['cycleLength']);
  });

  it('рабочий день weekly — начало задано', () => {
    const days = weekly().days;
    days[3] = { ...workday(4), startMinute: null } as never;
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.3.startMinute']);
  });

  it('рабочий день cycle — длительность задана', () => {
    const days = cycle().days;
    days[0] = { ...days[0]!, durationMinutes: null } as never;
    expect(errorPaths({ ...cycle(), days })).toEqual(['days.0.durationMinutes']);
  });

  it('рабочий день flexible — норма задана', () => {
    const days = flexible().days;
    days[2] = { ...days[2]!, durationMinutes: null } as never;
    expect(errorPaths({ ...flexible(), days })).toEqual(['days.2.durationMinutes']);
  });

  it('рабочий день flexible — начала нет', () => {
    const days = flexible().days;
    days[2] = { ...days[2]!, startMinute: 540 } as never;
    expect(errorPaths({ ...flexible(), days })).toEqual(['days.2.startMinute']);
  });

  it('выходной — без начала', () => {
    const days = weekly().days;
    days[5] = { ...dayOff(6), startMinute: 540 } as never;
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.5.startMinute']);
  });

  it('выходной — без длительности', () => {
    const days = weekly().days;
    days[5] = { ...dayOff(6), durationMinutes: 480 } as never;
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.5.durationMinutes']);
  });

  it('выходной — перерыв 0', () => {
    const days = weekly().days;
    days[5] = { ...dayOff(6), breakMinutes: 30 };
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.5.breakMinutes']);
  });

  it('перерыв меньше длительности', () => {
    const days = weekly().days;
    days[0] = { ...workday(1), durationMinutes: 60, breakMinutes: 60 };
    expect(errorPaths({ ...weekly(), days })).toEqual(['days.0.breakMinutes']);
  });

  it('допуски 0..120', () => {
    expect(errorPaths({ ...weekly(), lateToleranceMinutes: 121 })).toEqual(['lateToleranceMinutes']);
    expect(errorPaths({ ...weekly(), earlyToleranceMinutes: -1 })).toEqual(['earlyToleranceMinutes']);
    expect(errorPaths({ ...weekly(), lateToleranceMinutes: 120, earlyToleranceMinutes: 0 })).toEqual([]);
  });

  it('имя 1–100 символов', () => {
    expect(errorPaths({ ...weekly(), name: '   ' })).toEqual(['name']);
    expect(errorPaths({ ...weekly(), name: 'я'.repeat(101) })).toEqual(['name']);
    expect(errorPaths({ ...weekly(), name: 'я'.repeat(100) })).toEqual([]);
  });

  it('не у цикла длина и опорная дата обнуляются, дни сортируются', () => {
    const parsed = saveWorkScheduleSchema.parse({
      ...weekly(),
      cycleLength: 4,
      cycleAnchor: '2026-10-01',
      days: [...weekly().days].reverse(),
      calculation: undefined,
    });

    expect(parsed.cycleLength).toBeNull();
    expect(parsed.cycleAnchor).toBeNull();
    expect(parsed.calculation).toBe('firstLast');
    expect(parsed.days.map((day) => day.dayIndex)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
