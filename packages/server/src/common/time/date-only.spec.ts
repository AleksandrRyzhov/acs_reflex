import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { fromDbDate, toDbDate } from './date-only';

describe('date-only', () => {
  it('null остаётся null в обе стороны', () => {
    expect(toDbDate(null)).toBeNull();
    expect(fromDbDate(null)).toBeNull();
  });

  it('toDbDate/fromDbDate — обратные преобразования', () => {
    expect(fromDbDate(toDbDate('2026-06-15'))).toBe('2026-06-15');
  });

  describe('дата срока не сдвигается ни в одном часовом поясе', () => {
    const originalTz = process.env.TZ;

    afterEach(() => {
      process.env.TZ = originalTz;
    });

    const dates = ['2000-01-01', '2026-12-31', '2037-12-31'];
    const zones = ['Europe/Minsk', 'Pacific/Kiritimati', 'America/Los_Angeles'];

    for (const tz of zones) {
      it(`не сдвигается в ${tz}`, () => {
        process.env.TZ = tz;
        for (const date of dates) {
          expect(fromDbDate(toDbDate(date))).toBe(date);
        }
      });
    }
  });
});
