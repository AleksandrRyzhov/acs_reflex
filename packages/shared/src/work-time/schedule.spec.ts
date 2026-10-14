import { describe, expect, it } from 'bun:test';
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
  respectHolidays: true,
} as const;

/** Пн–Пт 09:00, 9 часов с часовым перерывом; Сб, Вс — выходные. */
const fiveDay: WorkScheduleDefinition = {
  ...base,
  kind: 'weekly',
  cycleLength: null,
  cycleAnchor: null,
  days: [1, 2, 3, 4, 5].map((index) => shift(index, 540, 540, 60)).concat([off(6), off(7)]),
};

/** 2/2: опорная дата 2026-10-01 — первый рабочий день. */
const twoByTwo: WorkScheduleDefinition = {
  ...base,
  kind: 'cycle',
  cycleLength: 4,
  cycleAnchor: '2026-10-01',
  days: [shift(1, 480, 720), shift(2, 480, 720), off(3), off(4)],
};

describe('planDay — смена графика на дату', () => {
  it('пятидневка — понедельник рабочий, воскресенье выходной', () => {
    // 2026-10-12 — понедельник, 2026-10-18 — воскресенье.
    expect(planDay(fiveDay, '2026-10-12', null)).toEqual({
      kind: 'shift',
      date: '2026-10-12',
      startMinute: 540,
      durationMinutes: 540,
      breakMinutes: 60,
    });
    expect(planDay(fiveDay, '2026-10-17', null)).toEqual({ kind: 'dayOff', date: '2026-10-17' });
    expect(planDay(fiveDay, '2026-10-18', null)).toEqual({ kind: 'dayOff', date: '2026-10-18' });
  });

  it('цикл 2/2 от опорной даты и до неё', () => {
    const kinds = (dates: string[]) => dates.map((date) => planDay(twoByTwo, date, null).kind);

    expect(kinds(['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'])).toEqual([
      'shift',
      'shift',
      'dayOff',
      'dayOff',
      'shift',
    ]);
    // До опорной даты цикл идёт назад: 09-30 и 09-29 — выходные, 09-28 и 09-27 — смены.
    expect(kinds(['2026-09-30', '2026-09-29', '2026-09-28', '2026-09-27'])).toEqual([
      'dayOff',
      'dayOff',
      'shift',
      'shift',
    ]);
    // Далеко назад: 2026-01-01 на 273 дня раньше опорной, 273 = 68·4 + 1 → день 4 цикла.
    expect(kinds(['2026-01-01', '2025-12-31'])).toEqual(['dayOff', 'dayOff']);
    expect(kinds(['2025-12-30'])).toEqual(['shift']);
  });

  it('«сутки через трое» (цикл 4, день 1 — смена 08:00 на 1440 мин)', () => {
    const dayThreeOff: WorkScheduleDefinition = {
      ...base,
      kind: 'cycle',
      cycleLength: 4,
      cycleAnchor: '2026-10-10',
      respectHolidays: false,
      days: [shift(1, 480, 1440), off(2), off(3), off(4)],
    };

    expect(planDay(dayThreeOff, '2026-10-10', null)).toEqual({
      kind: 'shift',
      date: '2026-10-10',
      startMinute: 480,
      durationMinutes: 1440,
      breakMinutes: 0,
    });
    expect(planDay(dayThreeOff, '2026-10-11', null).kind).toBe('dayOff');
    expect(planDay(dayThreeOff, '2026-10-13', null).kind).toBe('dayOff');
    expect(planDay(dayThreeOff, '2026-10-14', null).kind).toBe('shift');
    expect(planDay(dayThreeOff, '2026-10-06', null).kind).toBe('shift');
  });

  it('ночная смена 20:00 + 720 — смена даты начала', () => {
    const night: WorkScheduleDefinition = {
      ...fiveDay,
      days: [1, 2, 3, 4, 5].map((index) => shift(index, 1200, 720)).concat([off(6), off(7)]),
    };

    // Вторник 20:00 → среда 08:00 — смена вторника; пятничная смена кончается в субботу.
    expect(planDay(night, '2026-10-13', null)).toEqual({
      kind: 'shift',
      date: '2026-10-13',
      startMinute: 1200,
      durationMinutes: 720,
      breakMinutes: 0,
    });
    expect(planDay(night, '2026-10-16', null).kind).toBe('shift');
    expect(planDay(night, '2026-10-17', null).kind).toBe('dayOff');
  });

  it('свободный график — норма', () => {
    const flexible: WorkScheduleDefinition = {
      ...fiveDay,
      kind: 'flexible',
      days: [1, 2, 3, 4, 5]
        .map((index): WorkDayDefinition => ({ dayIndex: index, isWorking: true, startMinute: null, durationMinutes: 480, breakMinutes: 30 }))
        .concat([off(6), off(7)]),
    };

    expect(planDay(flexible, '2026-10-14', null)).toEqual({
      kind: 'norm',
      date: '2026-10-14',
      normMinutes: 480,
      breakMinutes: 30,
    });
    expect(planDay(flexible, '2026-10-18', null)).toEqual({ kind: 'dayOff', date: '2026-10-18' });
  });

  it('разные часовые пояса машины не меняют результат', () => {
    // Местные геттеры Date зависят от TZ машины: если функция их не зовёт,
    // результат одинаков в любом поясе (в том числе TZ=Asia/Vladivostok).
    const local = ['getDay', 'getDate', 'getMonth', 'getFullYear', 'getHours', 'getTimezoneOffset'] as const;
    const originals = local.map((name) => [name, Date.prototype[name]] as const);
    for (const name of local) {
      Date.prototype[name] = () => {
        throw new Error(`planDay called local Date.${name}`);
      };
    }
    try {
      expect(planDay(fiveDay, '2026-10-12', null).kind).toBe('shift');
      expect(planDay(fiveDay, '2026-10-18', null).kind).toBe('dayOff');
      expect(planDay(twoByTwo, '2026-09-28', null).kind).toBe('shift');
    } finally {
      for (const [name, original] of originals) Date.prototype[name] = original as never;
    }
  });
});
