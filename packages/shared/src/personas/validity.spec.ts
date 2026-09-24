import { afterEach, describe, expect, it } from 'bun:test';
import { localDateString, validityStatus } from './validity';

describe('validityStatus', () => {
  it('день начала — active', () => {
    expect(validityStatus({ validFrom: '2026-01-01', validUntil: '2026-12-31' }, '2026-01-01')).toBe('active');
  });

  it('день окончания — active (граница включительна)', () => {
    expect(validityStatus({ validFrom: '2026-01-01', validUntil: '2026-12-31' }, '2026-12-31')).toBe('active');
  });

  it('NULL с обеих сторон — всегда active', () => {
    expect(validityStatus({ validFrom: null, validUntil: null }, '2026-06-15')).toBe('active');
  });

  it('NULL с одной стороны (без начала)', () => {
    expect(validityStatus({ validFrom: null, validUntil: '2026-12-31' }, '2020-01-01')).toBe('active');
  });

  it('NULL с одной стороны (без конца)', () => {
    expect(validityStatus({ validFrom: '2020-01-01', validUntil: null }, '2099-01-01')).toBe('active');
  });

  it('pending — начало ещё не наступило', () => {
    expect(validityStatus({ validFrom: '2027-01-01', validUntil: null }, '2026-12-31')).toBe('pending');
  });

  it('expired — срок истёк', () => {
    expect(validityStatus({ validFrom: null, validUntil: '2026-01-01' }, '2026-01-02')).toBe('expired');
  });
});

describe('localDateString', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it('местная дата по часам среды выполнения (Europe/Minsk, конец года)', () => {
    process.env.TZ = 'Europe/Minsk';
    expect(localDateString(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });

  it('местная дата по часам среды выполнения (Europe/Minsk, начало года) — не toISOString()', () => {
    process.env.TZ = 'Europe/Minsk';
    // toISOString() дал бы здесь '2026-12-31' (UTC ещё вчера) — ради этого и тест.
    expect(localDateString(new Date(2027, 0, 1, 0, 30))).toBe('2027-01-01');
  });
});
