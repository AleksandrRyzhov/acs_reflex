import { describe, expect, it } from 'bun:test';
import { parseSearchDate } from './search-date';

describe('parseSearchDate', () => {
  it('день: ДД.ММ.ГГГГ → этот день, конец — следующий', () => {
    expect(parseSearchDate('03.10.2026')).toEqual({
      from: { year: 2026, month: 10, day: 3 },
      to: { year: 2026, month: 10, day: 4 },
    });
  });

  it('последний день года переходит в следующий год', () => {
    expect(parseSearchDate('31.12.2025')?.to).toEqual({ year: 2026, month: 1, day: 1 });
  });

  it('месяц: ММ.ГГГГ; декабрь кончается январём', () => {
    expect(parseSearchDate('12.2025')).toEqual({
      from: { year: 2025, month: 12, day: 1 },
      to: { year: 2026, month: 1, day: 1 },
    });
  });

  it('год: ГГГГ', () => {
    expect(parseSearchDate(' 2026 ')).toEqual({
      from: { year: 2026, month: 1, day: 1 },
      to: { year: 2027, month: 1, day: 1 },
    });
  });

  it('несуществующая и недописанная дата — null', () => {
    expect(parseSearchDate('30.02.2026')).toBeNull();
    expect(parseSearchDate('29.02.2025')).toBeNull();
    expect(parseSearchDate('13.2026')).toBeNull();
    expect(parseSearchDate('03.1')).toBeNull();
    expect(parseSearchDate('03.10.26')).toBeNull();
    expect(parseSearchDate('Иванов')).toBeNull();
  });

  it('29 февраля високосного года — дата', () => {
    expect(parseSearchDate('29.02.2028')?.to).toEqual({ year: 2028, month: 3, day: 1 });
  });
});
