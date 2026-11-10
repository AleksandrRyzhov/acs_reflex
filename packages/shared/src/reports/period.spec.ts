import { describe, expect, it } from 'bun:test';
import { reportQuerySchema } from './params';
import { reportPeriodDays, resolveReportPeriod, type ReportPeriodQuery } from './period';

const TZ = 'Europe/Moscow';
// Вторник, 13.10.2026, 01:30 по Москве — по UTC ещё понедельник 12-е.
const NOW = new Date('2026-10-12T22:30:00Z');

const dates = (query: ReportPeriodQuery, now = NOW) => {
  const period = resolveReportPeriod(query, now, TZ);
  return [period.from, period.to];
};

describe('resolveReportPeriod — виды периода', () => {
  it('today — сегодня по поясу сервера, а не по UTC', () => {
    expect(dates({ period: 'today' })).toEqual(['2026-10-13', '2026-10-13']);
  });

  it('yesterday', () => {
    expect(dates({ period: 'yesterday' })).toEqual(['2026-10-12', '2026-10-12']);
  });

  it('thisWeek — с понедельника по сегодня', () => {
    expect(dates({ period: 'thisWeek' })).toEqual(['2026-10-12', '2026-10-13']);
  });

  it('неделя с понедельника: в воскресенье thisWeek — с прошедшего понедельника', () => {
    const sunday = new Date('2026-10-18T09:00:00Z');
    expect(dates({ period: 'thisWeek' }, sunday)).toEqual(['2026-10-12', '2026-10-18']);
    expect(dates({ period: 'lastWeek' }, sunday)).toEqual(['2026-10-05', '2026-10-11']);
  });

  it('lastWeek — прошлые понедельник…воскресенье', () => {
    expect(dates({ period: 'lastWeek' })).toEqual(['2026-10-05', '2026-10-11']);
  });

  it('thisMonth — с первого числа по сегодня', () => {
    expect(dates({ period: 'thisMonth' })).toEqual(['2026-10-01', '2026-10-13']);
  });

  it('lastMonth — весь прошлый месяц', () => {
    expect(dates({ period: 'lastMonth' })).toEqual(['2026-09-01', '2026-09-30']);
  });

  it('lastMonth в январе — декабрь прошлого года', () => {
    expect(dates({ period: 'lastMonth' }, new Date('2027-01-10T09:00:00Z'))).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('custom — даты как заданы', () => {
    expect(dates({ period: 'custom', from: '2026-08-01', to: '2026-08-15' })).toEqual(['2026-08-01', '2026-08-15']);
  });

  it('границы: fromInstant — полночь первого дня, toInstant — полночь дня после последнего', () => {
    const period = resolveReportPeriod({ period: 'yesterday' }, NOW, TZ);
    expect(period.fromInstant.toISOString()).toBe('2026-10-11T21:00:00.000Z');
    expect(period.toInstant.toISOString()).toBe('2026-10-12T21:00:00.000Z');
  });

  it('длина периода — дни включительно', () => {
    expect(reportPeriodDays({ from: '2026-10-13', to: '2026-10-13' })).toBe(1);
    expect(reportPeriodDays({ from: '2026-09-01', to: '2026-09-30' })).toBe(30);
  });
});

describe('reportQuerySchema', () => {
  // Период без параметра — умолчание отчёта (`REPORT_CATALOG[тип].defaultPeriod`, шаг 154): его подставляет каркас.
  it('без параметров — период не задан, с вложенными подразделениями, без порога и без архива', () => {
    expect(reportQuerySchema.parse({})).toEqual({ includeNested: true, threshold: 0, archive: false } as never);
    expect(reportQuerySchema.parse({ archive: '1' }).archive).toBe(true);
  });

  it('custom без дат — ошибки по полям from и to', () => {
    const result = reportQuerySchema.safeParse({ period: 'custom' });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((issue) => issue.path.join('.')).sort()).toEqual(['from', 'to']);
  });

  it('custom: from позже to — ошибка по полю to', () => {
    const result = reportQuerySchema.safeParse({ period: 'custom', from: '2026-10-10', to: '2026-10-01' });
    expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(['to']);
  });

  it('списки через запятую, не больше 100 id', () => {
    const ids = Array.from({ length: 101 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
    expect(reportQuerySchema.safeParse({ personas: ids.slice(0, 100).join(',') }).success).toBe(true);
    const result = reportQuerySchema.safeParse({ personas: ids.join(',') });
    expect(result.error!.issues.map((issue) => issue.path.join('.'))).toEqual(['personas']);
  });

  it('includeNested=0 и номера зон', () => {
    const query = reportQuerySchema.parse({ includeNested: '0', territories: '3,7' });
    expect(query.includeNested).toBe(false);
    expect(query.territories).toEqual([3, 7]);
  });
});
