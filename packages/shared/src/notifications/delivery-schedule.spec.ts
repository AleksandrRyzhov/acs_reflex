import { describe, expect, it } from 'bun:test';
import { dueRun, nextRun, type ReportDeliverySchedule } from './delivery-schedule';

const TZ = 'Europe/Moscow';
/** Местное время Москвы (UTC+3) → момент. */
const msk = (local: string) => new Date(`${local}+03:00`);

const WEEKDAYS_0930: ReportDeliverySchedule = {
  frequency: 'daily',
  weekdays: [1, 2, 3, 4, 5],
  dayOfMonth: null,
  timeMinute: 9 * 60 + 30,
  since: msk('2026-10-01T00:00:00'),
};

const MONTHLY_1ST_0800: ReportDeliverySchedule = {
  frequency: 'monthly',
  weekdays: [],
  dayOfMonth: 1,
  timeMinute: 8 * 60,
  since: msk('2026-09-01T00:00:00'),
};

describe('delivery-schedule', () => {
  describe('будни 9:30', () => {
    it('в четверг до 9:30 следующий — сегодня в 9:30', () => {
      // 15.10.2026 — четверг.
      expect(nextRun(WEEKDAYS_0930, msk('2026-10-15T09:00:00'), TZ)).toEqual(msk('2026-10-15T09:30:00'));
    });

    it('в пятницу после 9:30 следующий — понедельник', () => {
      expect(nextRun(WEEKDAYS_0930, msk('2026-10-16T09:30:00'), TZ)).toEqual(msk('2026-10-19T09:30:00'));
    });

    it('в 9:30 четверга пора выполнить 9:30 четверга; после выполнения — ничего', () => {
      const now = msk('2026-10-15T09:30:20');
      expect(dueRun(WEEKDAYS_0930, msk('2026-10-14T09:30:00'), now, TZ)).toEqual(msk('2026-10-15T09:30:00'));
      expect(dueRun(WEEKDAYS_0930, msk('2026-10-15T09:30:00'), now, TZ)).toBeNull();
    });

    it('в субботу пора выполнить только пропущенную пятницу, если её не было', () => {
      const now = msk('2026-10-17T12:00:00');
      expect(dueRun(WEEKDAYS_0930, msk('2026-10-15T09:30:00'), now, TZ)).toEqual(msk('2026-10-16T09:30:00'));
      expect(dueRun(WEEKDAYS_0930, msk('2026-10-16T09:30:00'), now, TZ)).toBeNull();
    });

    it('опоздавший запуск получает плановый момент, а не «сейчас»', () => {
      expect(dueRun(WEEKDAYS_0930, msk('2026-10-14T09:30:00'), msk('2026-10-15T10:15:00'), TZ)).toEqual(
        msk('2026-10-15T09:30:00'),
      );
    });
  });

  describe('1-е число', () => {
    it('следующий — 1-е число следующего месяца в 8:00', () => {
      expect(nextRun(MONTHLY_1ST_0800, msk('2026-10-15T09:00:00'), TZ)).toEqual(msk('2026-11-01T08:00:00'));
    });

    it('1-го в 8:00 пора выполнить; 2-го — уже выполнено', () => {
      expect(dueRun(MONTHLY_1ST_0800, msk('2026-09-01T08:00:00'), msk('2026-10-01T08:00:30'), TZ)).toEqual(
        msk('2026-10-01T08:00:00'),
      );
      expect(dueRun(MONTHLY_1ST_0800, msk('2026-10-01T08:00:00'), msk('2026-10-02T08:00:00'), TZ)).toBeNull();
    });

    it('день 28 есть и в феврале', () => {
      const day28 = { ...MONTHLY_1ST_0800, dayOfMonth: 28 };
      expect(nextRun(day28, msk('2027-02-01T00:00:00'), TZ)).toEqual(msk('2027-02-28T08:00:00'));
    });
  });

  describe('переход месяца', () => {
    it('из 31 октября ежедневная переходит на 2 ноября (понедельник)', () => {
      // 31.10.2026 — суббота, 1.11 — воскресенье.
      expect(nextRun(WEEKDAYS_0930, msk('2026-10-30T10:00:00'), TZ)).toEqual(msk('2026-11-02T09:30:00'));
    });

    it('1-го до 8:00 пора выполнить прошлое 1-е число, если его не было', () => {
      expect(dueRun(MONTHLY_1ST_0800, null, msk('2026-11-01T07:59:00'), TZ)).toEqual(msk('2026-10-01T08:00:00'));
    });

    it('переход года: следующий после 31 декабря — 1 января', () => {
      expect(nextRun(MONTHLY_1ST_0800, msk('2026-12-31T23:59:00'), TZ)).toEqual(msk('2027-01-01T08:00:00'));
    });
  });

  describe('первый запуск после создания', () => {
    it('рассылка создана после 9:30 — «вчерашний» и сегодняшний моменты не выполняются', () => {
      const created = { ...WEEKDAYS_0930, since: msk('2026-10-15T11:00:00') };
      expect(dueRun(created, null, msk('2026-10-15T11:00:30'), TZ)).toBeNull();
      expect(dueRun(created, null, msk('2026-10-15T23:00:00'), TZ)).toBeNull();
    });

    it('создана до 9:30 — в 9:30 выполняется', () => {
      const created = { ...WEEKDAYS_0930, since: msk('2026-10-15T09:00:00') };
      expect(dueRun(created, null, msk('2026-10-15T09:30:10'), TZ)).toEqual(msk('2026-10-15T09:30:00'));
    });

    it('у созданной следующий запуск — ближайший после создания', () => {
      const created = { ...WEEKDAYS_0930, since: msk('2026-10-15T11:00:00') };
      expect(nextRun(created, created.since, TZ)).toEqual(msk('2026-10-16T09:30:00'));
    });
  });

  it('ежедневная без дней недели — запусков нет', () => {
    const empty = { ...WEEKDAYS_0930, weekdays: [] };
    expect(nextRun(empty, msk('2026-10-15T09:00:00'), TZ)).toBeNull();
    expect(dueRun(empty, null, msk('2026-10-15T09:31:00'), TZ)).toBeNull();
  });
});
