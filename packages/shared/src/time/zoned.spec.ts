import { describe, expect, it } from 'bun:test';
import {
  addDays,
  daysInclusive,
  formatZonedDateTime,
  isoWeekday,
  zonedDateString,
  zonedDayStart,
  zonedInstant,
  zonedMinuteOfDay,
} from './zoned';

const HOUR = 3_600_000;

describe('zonedDayStart — полночь даты в поясе', () => {
  it('Europe/Moscow: UTC+3 круглый год', () => {
    expect(zonedDayStart('2026-01-15', 'Europe/Moscow').toISOString()).toBe('2026-01-14T21:00:00.000Z');
    expect(zonedDayStart('2026-07-15', 'Europe/Moscow').toISOString()).toBe('2026-07-14T21:00:00.000Z');
  });

  it('Asia/Vladivostok: UTC+10 — полночь приходится на вчерашний день по UTC', () => {
    expect(zonedDayStart('2026-10-13', 'Asia/Vladivostok').toISOString()).toBe('2026-10-12T14:00:00.000Z');
  });

  it('Europe/Berlin: весенний переход — сутки 23 часа, полночь по зимнему смещению', () => {
    const day = zonedDayStart('2026-03-29', 'Europe/Berlin');
    const next = zonedDayStart('2026-03-30', 'Europe/Berlin');
    expect(day.toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(next.toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(next.getTime() - day.getTime()).toBe(23 * HOUR);
  });

  it('Europe/Berlin: осенний переход — сутки 25 часов, полночь по летнему смещению', () => {
    const day = zonedDayStart('2026-10-25', 'Europe/Berlin');
    const next = zonedDayStart('2026-10-26', 'Europe/Berlin');
    expect(day.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(next.toISOString()).toBe('2026-10-25T23:00:00.000Z');
    expect(next.getTime() - day.getTime()).toBe(25 * HOUR);
  });

  it('переход в саму полночь (America/Santiago): первый момент дня — 01:00', () => {
    // 2026-09-06: в 00:00 часы прыгают на 01:00, UTC−4 → UTC−3.
    const start = zonedDayStart('2026-09-06', 'America/Santiago');
    expect(zonedDateString(start, 'America/Santiago')).toBe('2026-09-06');
    expect(zonedDateString(new Date(start.getTime() - 1000), 'America/Santiago')).toBe('2026-09-05');
  });
});

describe('zonedDateString — дата момента в поясе', () => {
  it('один момент — разные даты в разных поясах', () => {
    const instant = new Date('2026-10-12T22:30:00Z');
    expect(zonedDateString(instant, 'Europe/Moscow')).toBe('2026-10-13');
    expect(zonedDateString(instant, 'Europe/Berlin')).toBe('2026-10-13');
    expect(zonedDateString(instant, 'UTC')).toBe('2026-10-12');
  });

  it('полночь — уже новая дата, миг до неё — старая', () => {
    const midnight = zonedDayStart('2026-10-13', 'Europe/Moscow');
    expect(zonedDateString(midnight, 'Europe/Moscow')).toBe('2026-10-13');
    expect(zonedDateString(new Date(midnight.getTime() - 1), 'Europe/Moscow')).toBe('2026-10-12');
  });
});

describe('календарь дат', () => {
  it('addDays переходит через месяц и год', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('isoWeekday: понедельник — 0, воскресенье — 6', () => {
    expect(isoWeekday('2026-10-12')).toBe(0);
    expect(isoWeekday('2026-10-18')).toBe(6);
  });

  it('daysInclusive: один день — 1', () => {
    expect(daysInclusive('2026-10-13', '2026-10-13')).toBe(1);
    expect(daysInclusive('2026-01-01', '2026-12-31')).toBe(365);
  });

  it('formatZonedDateTime — ДД.ММ.ГГГГ ЧЧ:ММ:СС в поясе', () => {
    expect(formatZonedDateTime(new Date('2026-10-12T22:05:09Z'), 'Europe/Moscow')).toBe('13.10.2026 01:05:09');
  });
});

describe('zonedInstant — момент «дата + минута суток» в поясе', () => {
  it('Europe/Moscow: 09:00, минута за пределами суток — соседние дни', () => {
    expect(zonedInstant('2026-10-12', 540, 'Europe/Moscow').toISOString()).toBe('2026-10-12T06:00:00.000Z');
    // −240 — 20:00 предыдущего дня; 1920 — 08:00 следующего.
    expect(zonedInstant('2026-10-12', -240, 'Europe/Moscow').toISOString()).toBe('2026-10-11T17:00:00.000Z');
    expect(zonedInstant('2026-10-12', 1920, 'Europe/Moscow').toISOString()).toBe('2026-10-13T05:00:00.000Z');
  });

  it('Europe/Berlin: время настенное по обе стороны перехода', () => {
    // 2026-03-29: в 02:00 часы прыгают на 03:00 (UTC+1 → UTC+2).
    expect(zonedInstant('2026-03-29', 60, 'Europe/Berlin').toISOString()).toBe('2026-03-29T00:00:00.000Z');
    expect(zonedInstant('2026-03-29', 540, 'Europe/Berlin').toISOString()).toBe('2026-03-29T07:00:00.000Z');
    // 02:30 не существует — как у new Date: 03:30 летнего времени.
    expect(zonedInstant('2026-03-29', 150, 'Europe/Berlin').toISOString()).toBe('2026-03-29T01:30:00.000Z');
    // 2026-10-25: 02:30 бывает дважды — берётся более ранний момент (летнее время).
    expect(zonedInstant('2026-10-25', 150, 'Europe/Berlin').toISOString()).toBe('2026-10-25T00:30:00.000Z');
  });
});

describe('zonedMinuteOfDay — минута местных суток', () => {
  it('один момент — разные минуты в разных поясах', () => {
    const instant = new Date('2026-10-12T06:30:00Z');
    expect(zonedMinuteOfDay(instant, 'Europe/Moscow')).toBe(570);
    expect(zonedMinuteOfDay(instant, 'Asia/Vladivostok')).toBe(990);
    expect(zonedMinuteOfDay(zonedInstant('2026-10-12', 1439, 'Asia/Vladivostok'), 'Asia/Vladivostok')).toBe(1439);
  });
});
