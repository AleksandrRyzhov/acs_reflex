import { describe, expect, it } from 'bun:test';
import { assignCardSchema, normalizeCardNumber } from './persona-card';

describe('номер карты', () => {
  it('пробелы убираются, ведущие нули сохраняются', () => {
    expect(normalizeCardNumber(' 0012 345 678 ')).toBe('0012345678');
    expect(assignCardSchema.parse({ number: '0012 345 678' }).number).toBe('0012345678');
  });

  it('только цифры, от 1 до 20', () => {
    expect(assignCardSchema.safeParse({ number: '1' }).success).toBe(true);
    expect(assignCardSchema.safeParse({ number: '1'.repeat(20) }).success).toBe(true);
    expect(assignCardSchema.safeParse({ number: '1'.repeat(21) }).success).toBe(false);
    expect(assignCardSchema.safeParse({ number: '   ' }).success).toBe(false);
    expect(assignCardSchema.safeParse({ number: '123,45678' }).success).toBe(false);
  });
});
