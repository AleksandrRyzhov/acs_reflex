import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  formatDeviceTimeZone,
  formatIsapiDateTime,
  formatIsapiLocalDateTime,
  formatUtcOffset,
  parseDeviceTimeZone,
  parseIsapiDateTime,
  parseUtcOffset,
  wallClockToInstant,
  type IsapiDateTime,
} from './time';
import { parseXml } from './xml';

const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string) => readFileSync(fileURLToPath(new URL(path, RECON)));

function absolute(parsed: IsapiDateTime | null): { instant: Date; offsetMinutes: number | null } {
  if (parsed?.kind !== 'absolute') throw new Error(`expected an absolute time, got ${JSON.stringify(parsed)}`);
  return parsed;
}

describe('recon samples (step 85)', () => {
  test('System/time: localTime and timeZone agree', () => {
    const root = parseXml(sample('system/time.xml'));
    const time = absolute(parseIsapiDateTime(root.childText('localTime')!));
    expect(time.instant.toISOString()).toBe('2026-09-27T20:54:42.000Z');
    expect(time.offsetMinutes).toBe(180);
    expect(parseDeviceTimeZone(root.childText('timeZone')!)).toEqual({ offsetMinutes: 180, hasDst: false });
  });

  // settings.log.md: what the terminal read back after each zone was set.
  test.each([
    ['CST-3:00:00', '2026-09-28T00:32:37+03:00', 180],
    ['CST-2:00:00', '2026-09-27T23:32:37+02:00', 120],
    ['CST+5:00:00', '2026-09-27T16:32:38-05:00', -300],
  ] as const)('zone %s is the inverted sign of %s', (zone, localTime, offset) => {
    expect(parseDeviceTimeZone(zone)?.offsetMinutes).toBe(offset);
    expect(absolute(parseIsapiDateTime(localTime)).offsetMinutes).toBe(offset);
    expect(formatDeviceTimeZone(offset)).toBe(zone);
  });

  test('the same instant read back in three zones', () => {
    // settings.log.md: server 21:32:37Z, device read back in +3 and +2.
    const plus3 = absolute(parseIsapiDateTime('2026-09-28T00:32:37+03:00')).instant;
    const plus2 = absolute(parseIsapiDateTime('2026-09-27T23:32:37+02:00')).instant;
    expect(plus3.toISOString()).toBe('2026-09-27T21:32:37.000Z');
    expect(plus2.getTime()).toBe(plus3.getTime());
  });

  test('AcsEvent page: every dateTime is absolute and round-trips', () => {
    const page = JSON.parse(sample('behavior/acsEvent-page1.json').toString('utf8')) as {
      AcsEvent: { InfoList: { time: string }[] };
    };
    expect(page.AcsEvent.InfoList.length).toBeGreaterThan(0);
    for (const event of page.AcsEvent.InfoList) {
      const time = absolute(parseIsapiDateTime(event.time));
      expect(formatIsapiDateTime(time.instant, time.offsetMinutes!)).toBe(event.time);
    }
  });
});

describe('parseIsapiDateTime', () => {
  test('Z without timeDiff: absolute, device offset unknown', () => {
    const time = absolute(parseIsapiDateTime('1986-05-03T18:00:00Z'));
    expect(time.instant.toISOString()).toBe('1986-05-03T18:00:00.000Z');
    expect(time.offsetMinutes).toBeNull();
  });

  test('Z with timeDiff (older firmware, spec 4.2.4): offset from timeDiff, instant from Z', () => {
    const time = absolute(parseIsapiDateTime('1986-05-03T18:00:00Z', '+08:00'));
    expect(time.instant.toISOString()).toBe('1986-05-03T18:00:00.000Z');
    expect(time.offsetMinutes).toBe(480);
    expect(formatIsapiDateTime(time.instant, 480)).toBe('1986-05-04T02:00:00+08:00');
  });

  test('an explicit offset wins over timeDiff', () => {
    const time = absolute(parseIsapiDateTime('2026-09-28T00:00:00+03:00', '+08:00'));
    expect(time.offsetMinutes).toBe(180);
    expect(time.instant.toISOString()).toBe('2026-09-27T21:00:00.000Z');
  });

  test('no offset: a wall clock, not the server-local time', () => {
    const parsed = parseIsapiDateTime('2037-12-31T23:59:59');
    expect(parsed).toEqual({
      kind: 'local',
      wall: { year: 2037, month: 12, day: 31, hour: 23, minute: 59, second: 59, millisecond: 0 },
    });
    if (parsed?.kind !== 'local') throw new Error('unreachable');
    expect(wallClockToInstant(parsed.wall, 180).toISOString()).toBe('2037-12-31T20:59:59.000Z');
  });

  test('no offset but timeDiff: resolved with it', () => {
    const time = absolute(parseIsapiDateTime('2026-09-28T00:32:37', '+03:00'));
    expect(time.instant.toISOString()).toBe('2026-09-27T21:32:37.000Z');
  });

  test('fractions of a second: milliseconds kept, the rest truncated', () => {
    expect(absolute(parseIsapiDateTime('2017-08-16T20:17:06.123+08:00')).instant.toISOString()).toBe(
      '2017-08-16T12:17:06.123Z',
    );
    expect(absolute(parseIsapiDateTime('2017-08-16T20:17:06.5Z')).instant.getUTCMilliseconds()).toBe(500);
    expect(absolute(parseIsapiDateTime('2017-08-16T20:17:06.123999Z')).instant.getUTCMilliseconds()).toBe(123);
  });

  test('compact offset +0300 and surrounding whitespace are accepted', () => {
    expect(absolute(parseIsapiDateTime(' 2026-09-28T00:00:00+0300 ')).offsetMinutes).toBe(180);
  });

  test.each([
    ['empty', ''],
    ['date only', '2026-09-28'],
    ['space instead of T', '2026-09-28 00:00:00'],
    ['no seconds', '2026-09-28T00:00'],
    ['month 13', '2026-13-01T00:00:00'],
    ['30 February', '2026-02-30T00:00:00'],
    ['29 February of a non-leap year', '2026-02-29T00:00:00'],
    ['hour 24', '2026-09-28T24:00:00'],
    ['second 60', '2026-09-28T00:00:60'],
    ['offset minutes 60', '2026-09-28T00:00:00+03:60'],
    ['offset beyond 18 h', '2026-09-28T00:00:00+19:00'],
    ['garbage', 'yesterday'],
  ])('%s → null', (_label, value) => {
    expect(parseIsapiDateTime(value)).toBeNull();
  });

  test('29 February of a leap year is fine; a broken timeDiff is not', () => {
    expect(parseIsapiDateTime('2028-02-29T12:00:00Z')).not.toBeNull();
    expect(parseIsapiDateTime('2026-09-28T00:00:00Z', 'UTC+3')).toBeNull();
    expect(absolute(parseIsapiDateTime('2026-09-28T00:00:00Z', '')).offsetMinutes).toBeNull();
  });
});

describe('formatting', () => {
  const instant = new Date('2026-09-27T21:32:37.918Z');

  test('with offset and local (Valid form), milliseconds truncated', () => {
    expect(formatIsapiDateTime(instant, 180)).toBe('2026-09-28T00:32:37+03:00');
    expect(formatIsapiDateTime(instant, -300)).toBe('2026-09-27T16:32:37-05:00');
    expect(formatIsapiDateTime(instant, 330)).toBe('2026-09-28T03:02:37+05:30');
    expect(formatIsapiLocalDateTime(instant, 180)).toBe('2026-09-28T00:32:37');
    expect(formatIsapiLocalDateTime(instant, 0)).toBe('2026-09-27T21:32:37');
  });

  test('offsets', () => {
    expect(formatUtcOffset(180)).toBe('+03:00');
    expect(formatUtcOffset(-570)).toBe('-09:30');
    expect(formatUtcOffset(0)).toBe('+00:00');
    expect(parseUtcOffset('Z')).toBe(0);
    expect(parseUtcOffset('-09:30')).toBe(-570);
    expect(parseUtcOffset('3')).toBeNull();
  });

  test('invalid arguments are programmer errors', () => {
    expect(() => formatIsapiDateTime(instant, 1.5)).toThrow(RangeError);
    expect(() => formatIsapiDateTime(instant, 19 * 60)).toThrow(RangeError);
    expect(() => formatIsapiLocalDateTime(new Date(Number.NaN), 0)).toThrow(RangeError);
    expect(() => formatDeviceTimeZone(Number.NaN)).toThrow(RangeError);
  });
});

describe('device time zone', () => {
  test('half-hour zones and zero', () => {
    expect(parseDeviceTimeZone('CST-5:30:00')?.offsetMinutes).toBe(330);
    expect(formatDeviceTimeZone(330)).toBe('CST-5:30:00');
    expect(formatDeviceTimeZone(-570)).toBe('CST+9:30:00');
    expect(formatDeviceTimeZone(0)).toBe('CST+0:00:00');
    expect(Object.is(parseDeviceTimeZone('CST-0:00:00')?.offsetMinutes, 0)).toBe(true);
  });

  test('POSIX forms: no sign means west, short offsets', () => {
    expect(parseDeviceTimeZone('CST8')?.offsetMinutes).toBe(-480);
    expect(parseDeviceTimeZone('CST-8')?.offsetMinutes).toBe(480);
  });

  test('DST rules are recognised, the standard offset is returned', () => {
    expect(parseDeviceTimeZone('CST-1:00:00DST01:00:00,M3.5.0/02:00:00,M10.5.0/03:00:00')).toEqual({
      offsetMinutes: 60,
      hasDst: true,
    });
  });

  test.each(['', 'CST', '+3:00:00', 'CST-3:00:30', 'CST-25:00:00', 'CST-3:00:00,', 'Europe/Minsk'])(
    '%p → null',
    (value) => {
      expect(parseDeviceTimeZone(value)).toBeNull();
    },
  );
});

// bun test runs in UTC, the Pi in the site's zone — zone mistakes are invisible
// in tests unless the zone is changed (stage2 plan, «События устройств»).
describe('independent of the process time zone', () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  test('TZ=Europe/Minsk and TZ=America/New_York give the same results', () => {
    const run = () => {
      const local = parseIsapiDateTime('2026-09-28T00:32:37');
      if (local?.kind !== 'local') throw new Error('unreachable');
      return [
        wallClockToInstant(local.wall, 180).toISOString(),
        absolute(parseIsapiDateTime('2026-09-28T00:32:37+03:00')).instant.toISOString(),
        formatIsapiDateTime(new Date('2026-09-27T21:32:37Z'), 180),
        formatIsapiLocalDateTime(new Date('2026-09-27T21:32:37Z'), 180),
      ];
    };
    process.env.TZ = 'Europe/Minsk';
    // Proves the zone switch took effect — otherwise the test proves nothing.
    expect(new Date('2026-09-28T00:32:37').toISOString()).toBe('2026-09-27T21:32:37.000Z');
    const minsk = run();
    process.env.TZ = 'America/New_York';
    const newYork = run();
    expect(minsk).toEqual([
      '2026-09-27T21:32:37.000Z',
      '2026-09-27T21:32:37.000Z',
      '2026-09-28T00:32:37+03:00',
      '2026-09-28T00:32:37',
    ]);
    expect(newYork).toEqual(minsk);
  });
});
