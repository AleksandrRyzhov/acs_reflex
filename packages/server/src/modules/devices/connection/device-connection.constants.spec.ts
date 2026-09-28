import { describe, expect, it } from 'bun:test';
import { backoffDelayMs } from './device-connection.constants';

const SETTINGS = { backoffInitialMs: 1_000, backoffMaxMs: 60_000 };

describe('backoffDelayMs', () => {
  it('удваивается с каждой неудачей подряд и упирается в минуту', () => {
    const top = (failures: number) => backoffDelayMs(failures, SETTINGS, () => 1);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(top)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    expect(top(1_000)).toBe(60_000);
  });

  it('разброс — вторая половина паузы: не короче половины, не длиннее целой', () => {
    expect(backoffDelayMs(3, SETTINGS, () => 0)).toBe(2_000);
    expect(backoffDelayMs(3, SETTINGS, () => 0.5)).toBe(3_000);
    expect(backoffDelayMs(20, SETTINGS, () => 0)).toBe(30_000);
  });

  it('без неудач — без паузы', () => {
    expect(backoffDelayMs(0, SETTINGS)).toBe(0);
  });
});
