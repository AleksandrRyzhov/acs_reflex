import { describe, expect, test } from 'bun:test';
import { formatDateOnly, formatEventTime } from './format';

describe('formatDateOnly', () => {
  test('срок доступа ГГГГ-ММ-ДД → ДД.ММ.ГГГГ разбором строки, без сдвига часового пояса', () => {
    expect(formatDateOnly('2026-12-31')).toBe('31.12.2026');
    expect(formatDateOnly('2027-01-01')).toBe('01.01.2027');
  });
});

describe('formatEventTime', () => {
  const now = new Date(2026, 9, 11, 15, 0, 0);

  test('сегодняшнее событие — только время с секундами', () => {
    const text = formatEventTime(new Date(2026, 9, 11, 9, 5, 7).toISOString(), now);
    expect(text).toContain('09:05:07');
    expect(text).not.toContain('2026');
  });

  test('вчерашнее — дата и время до минут', () => {
    const text = formatEventTime(new Date(2026, 9, 10, 23, 59, 30).toISOString(), now);
    expect(text).toContain('10.10.2026');
    expect(text).toContain('23:59');
    expect(text).not.toContain('23:59:30');
  });
});
