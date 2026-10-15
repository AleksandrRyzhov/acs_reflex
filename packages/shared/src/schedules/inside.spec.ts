import { describe, expect, it } from 'bun:test';
import { isInsideSchedule } from './inside';

// 2026-10-12 — понедельник. Москва — UTC+3 без перехода времени.
const TZ = 'Europe/Moscow';
const at = (isoLocal: string) => new Date(`${isoLocal}+03:00`);
const workdays = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 9 * 60, endMinute: 18 * 60 }));

describe('isInsideSchedule', () => {
  it('будний день внутри интервала — да; начало включительно, конец — нет', () => {
    expect(isInsideSchedule(workdays, at('2026-10-12T09:00:00'), TZ)).toBe(true);
    expect(isInsideSchedule(workdays, at('2026-10-12T17:59:59'), TZ)).toBe(true);
    expect(isInsideSchedule(workdays, at('2026-10-12T18:00:00'), TZ)).toBe(false);
    expect(isInsideSchedule(workdays, at('2026-10-12T08:59:00'), TZ)).toBe(false);
  });

  it('выходной — нет', () => {
    expect(isInsideSchedule(workdays, at('2026-10-18T12:00:00'), TZ)).toBe(false);
  });

  it('день недели — по местному времени, а не по UTC', () => {
    // Пн 01:00 в Москве — ещё воскресенье в UTC.
    const mondayNight = [{ weekday: 1, startMinute: 0, endMinute: 120 }];
    expect(isInsideSchedule(mondayNight, at('2026-10-12T01:00:00'), TZ)).toBe(true);
  });

  it('ночь — двумя интервалами: пн 22:00–24:00 и вт 00:00–06:00', () => {
    const night = [
      { weekday: 1, startMinute: 22 * 60, endMinute: 1440 },
      { weekday: 2, startMinute: 0, endMinute: 6 * 60 },
    ];
    expect(isInsideSchedule(night, at('2026-10-12T23:30:00'), TZ)).toBe(true);
    expect(isInsideSchedule(night, at('2026-10-13T03:00:00'), TZ)).toBe(true);
    expect(isInsideSchedule(night, at('2026-10-13T07:00:00'), TZ)).toBe(false);
  });
});
