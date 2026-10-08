import { describe, expect, test } from 'bun:test';
import { clearFilters, filterCount, journalParams, journalSearchSchema, periodBounds, toLocalValue } from './journal-search';

// 06.10.2026 13:30 по местному времени — расчёт календарных суток идёт в нём же.
const NOW = new Date(2026, 9, 6, 13, 30).getTime();
const local = (date: Date | undefined) => date && toLocalValue(date);

describe('период журнала', () => {
  test('последние сутки — без границ: их подставляет сервер', () => {
    expect(periodBounds({}, NOW)).toEqual({});
  });

  test('сегодня — с полуночи, без конца: лента живая', () => {
    const bounds = periodBounds({ period: 'today' }, NOW);
    expect(local(bounds.from)).toBe('2026-10-06T00:00');
    expect(bounds.to).toBeUndefined();
  });

  test('вчера — целые календарные сутки до последней миллисекунды', () => {
    const bounds = periodBounds({ period: 'yesterday' }, NOW);
    expect(local(bounds.from)).toBe('2026-10-05T00:00');
    expect(bounds.to?.getTime()).toBe(new Date(2026, 9, 6).getTime() - 1);
  });

  test('скользящие 7 дней — от «сейчас» назад', () => {
    expect(periodBounds({ period: 'week' }, NOW).from?.getTime()).toBe(NOW - 7 * 24 * 3_600_000);
  });

  test('свой период: «по 18:00» включает всю минуту 18:00', () => {
    const bounds = periodBounds({ period: 'custom', from: '2026-10-01T08:00', to: '2026-10-05T18:00' }, NOW);
    expect(local(bounds.from)).toBe('2026-10-01T08:00');
    expect(bounds.to?.getTime()).toBe(new Date(2026, 9, 5, 18, 0, 59, 999).getTime());
  });

  test('свой период только с концом — с начала его дня, а не «сутки до сейчас»', () => {
    const bounds = periodBounds({ period: 'custom', to: '2026-09-20T12:00' }, NOW);
    expect(local(bounds.from)).toBe('2026-09-20T00:00');
  });
});

describe('условия фильтра', () => {
  test('вкладка источника — не условие фильтра и сбросом не снимается', () => {
    expect(filterCount({ src: 'access' })).toBe(0);
    expect(clearFilters({ src: 'access', device: 'd', persona: 'x' })).toEqual({ src: 'access' });
  });

  test('период по умолчанию и пустой свой период не считаются', () => {
    expect(filterCount({ period: 'day' })).toBe(0);
    expect(filterCount({ period: 'custom' })).toBe(0);
    expect(filterCount({ period: 'week', device: 'd', q: 'карта' })).toBe(3);
  });

  test('числовой поиск из набранной руками ссылки не теряется', () => {
    expect(journalSearchSchema.parse({ q: 1111 }).q).toBe('1111');
  });

  test('испорченная граница периода отбрасывается, а не ломает экран', () => {
    expect(journalSearchSchema.parse({ period: 'custom', from: 'вчера' }).from).toBeUndefined();
  });

  test('зоны из ссылки: одна зона числом не теряется, испорченный список отбрасывается', () => {
    expect(journalSearchSchema.parse({ territories: 3 }).territories).toBe('3');
    expect(journalSearchSchema.parse({ territories: '3,12' }).territories).toBe('3,12');
    expect(journalSearchSchema.parse({ territories: '3,офис' }).territories).toBeUndefined();
  });

  test('зоны — условие фильтра и уходят в запрос номерами', () => {
    expect(filterCount({ territories: '3' })).toBe(1);
    expect(journalParams({ territories: '3,12' }, NOW).territories).toEqual(['3', '12']);
  });
});
