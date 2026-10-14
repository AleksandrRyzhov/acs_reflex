import { describe, expect, it } from 'bun:test';
import { datesBetween, firstOpenAssignmentDate, isAssignmentPending, scheduleOnDate, type DatedAssignment } from './assignments';

const row = (validFrom: string, workScheduleId: string | null): DatedAssignment => ({ validFrom, workScheduleId });

/** Какой график на дату (шаг 150, ADR-0031, п. 4). */
describe('scheduleOnDate', () => {
  it('строка сотрудника важнее подразделения', () => {
    expect(scheduleOnDate('2026-10-15', [row('2026-10-01', 'personal')], [[row('2026-09-01', 'warehouse')]])).toEqual({
      workScheduleId: 'personal',
      source: 'persona',
    });
  });

  it('строка сотрудника с null возвращает к подразделению', () => {
    const personaRows = [row('2026-10-01', 'personal'), row('2026-10-10', null)];
    const chain = [[row('2026-09-01', 'warehouse')]];

    expect(scheduleOnDate('2026-10-05', personaRows, chain)).toEqual({ workScheduleId: 'personal', source: 'persona' });
    expect(scheduleOnDate('2026-10-10', personaRows, chain)).toEqual({
      workScheduleId: 'warehouse',
      source: 'department',
      departmentIndex: 0,
    });
  });

  it('ближайшее подразделение вверх по дереву', () => {
    // Своё подразделение без графика, у родителя — свой, у корня — общий.
    const chain = [[], [row('2026-01-01', 'parent')], [row('2025-01-01', 'root')]];
    expect(scheduleOnDate('2026-10-15', [], chain)).toEqual({
      workScheduleId: 'parent',
      source: 'department',
      departmentIndex: 1,
    });
    // До строки родителя действует корень.
    expect(scheduleOnDate('2025-12-31', [], chain)).toEqual({
      workScheduleId: 'root',
      source: 'department',
      departmentIndex: 2,
    });
  });

  it('будущая строка ещё не действует', () => {
    const chain = [[row('2026-09-01', 'old'), row('2026-11-01', 'new')]];
    expect(scheduleOnDate('2026-10-31', [row('2026-11-01', 'personal')], chain)).toEqual({
      workScheduleId: 'old',
      source: 'department',
      departmentIndex: 0,
    });
    // С даты строки — уже действует.
    expect(scheduleOnDate('2026-11-01', [], chain).workScheduleId).toBe('new');
  });

  it('нет ничего — none', () => {
    expect(scheduleOnDate('2026-10-15', [], [])).toEqual({ workScheduleId: null, source: 'none' });
    // Строки есть, но все позже даты; у сотрудника — только «как у подразделения».
    expect(scheduleOnDate('2026-10-15', [row('2026-01-01', null)], [[row('2026-11-01', 'later')], []])).toEqual({
      workScheduleId: null,
      source: 'none',
    });
  });

  it('порядок строк не важен', () => {
    const rows = [row('2026-03-01', 'march'), row('2026-01-01', 'january'), row('2026-02-01', 'february')];
    for (const order of [rows, [...rows].reverse(), [rows[1]!, rows[2]!, rows[0]!]]) {
      expect(scheduleOnDate('2026-02-15', order, []).workScheduleId).toBe('february');
      expect(scheduleOnDate('2026-02-15', [], [order]).workScheduleId).toBe('february');
    }
  });
});

describe('даты назначений', () => {
  it('первое открытое число — первое число текущего месяца', () => {
    expect(firstOpenAssignmentDate('2026-10-14')).toBe('2026-10-01');
    expect(firstOpenAssignmentDate('2026-01-01')).toBe('2026-01-01');
  });

  it('удалить можно только ещё не вступившую строку', () => {
    expect(isAssignmentPending('2026-10-15', '2026-10-14')).toBe(true);
    expect(isAssignmentPending('2026-10-14', '2026-10-14')).toBe(false);
  });

  it('даты периода включительно, через границу месяца', () => {
    expect(datesBetween('2026-10-30', '2026-11-01')).toEqual(['2026-10-30', '2026-10-31', '2026-11-01']);
    expect(datesBetween('2026-11-02', '2026-11-01')).toEqual([]);
  });
});
