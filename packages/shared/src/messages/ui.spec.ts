import { describe, expect, it } from 'bun:test';
import { formatDowntime } from './ui';

describe('formatDowntime', () => {
  it('два старших разряда, без нулевых', () => {
    expect(formatDowntime(40_000)).toBe('40 с');
    expect(formatDowntime(5 * 60_000)).toBe('5 мин');
    expect(formatDowntime(2 * 3_600_000 + 5 * 60_000 + 12_000)).toBe('2 ч 5 мин');
    expect(formatDowntime(3 * 86_400_000 + 4 * 3_600_000 + 60_000)).toBe('3 дня 4 ч');
    expect(formatDowntime(86_400_000)).toBe('1 день');
  });

  it('меньше секунды и отрицательное (часы сервера сдвинулись) — «0 с»', () => {
    expect(formatDowntime(300)).toBe('0 с');
    expect(formatDowntime(-5_000)).toBe('0 с');
  });
});
