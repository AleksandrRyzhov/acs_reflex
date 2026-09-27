/**
 * ISAPI date-times and the device time zone string (stage2 plan, «Транспорт
 * ISAPI» → «Время ISAPI», «Время»; recon В4, В12).
 *
 * Three forms come from devices and the ISAPI spec (docs/iflow, 4.2.4):
 * - with an offset — `2026-09-28T00:32:37+03:00` (F-KD-3323PMC events, `time`);
 * - UTC — `1986-05-03T18:00:00Z`, sometimes with a separate `timeDiff: "+08:00"`
 *   (older firmware);
 * - no offset — `2026-09-28T00:32:37`, the device's local wall clock
 *   (`UserInfo.Valid`, search conditions).
 *
 * The third form is why this module exists: `new Date('2026-09-28T00:32:37')`
 * reads it in the SERVER's zone, and tests run in UTC while the Pi runs in the
 * site's zone — the error would never show in tests. Here such a string stays
 * a wall clock until the caller says which offset it is in.
 *
 * All parsing is strict and returns `null` on anything else: the input is
 * device data, and the caller decides what an unreadable time means (step 99
 * falls back to the receive time).
 */

/** A wall-clock reading with no zone attached. `month` is 1–12. */
export type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

export type IsapiDateTime =
  /**
   * A point in time. `offsetMinutes` is the device's local offset when the
   * string told it (`+03:00`, or `Z` with `timeDiff`), `null` for bare `Z`.
   */
  | { kind: 'absolute'; instant: Date; offsetMinutes: number | null }
  /** No offset and no `timeDiff`: resolve with `wallClockToInstant` and the device's offset. */
  | { kind: 'local'; wall: WallClock };

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})?$/;
const OFFSET = /^([+-])(\d{2}):?(\d{2})$/;

// ISO 8601 / RFC 3339 bound; real zones are within −12:00…+14:00.
const MAX_OFFSET_MINUTES = 18 * 60;

/**
 * Parses an ISAPI date-time. `timeDiff` is the optional companion field of
 * the TZ form (spec 4.2.4): the device's local offset. It places a `Z` time
 * in the device zone and turns a bare local time into an absolute one; when
 * the string has its own offset, that offset wins.
 */
export function parseIsapiDateTime(value: string, timeDiff?: string | null): IsapiDateTime | null {
  const match = DATE_TIME.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, fraction, zone] = match;
  const wall: WallClock = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h),
    minute: Number(mi),
    second: Number(s),
    // Millisecond precision: `access_events.occurred_at` is timestamp(3).
    millisecond: fraction ? Number(fraction.slice(0, 3).padEnd(3, '0')) : 0,
  };
  if (!isValidWallClock(wall)) return null;

  let diff: number | null = null;
  if (timeDiff !== undefined && timeDiff !== null && timeDiff.trim() !== '') {
    diff = parseUtcOffset(timeDiff.trim());
    if (diff === null) return null;
  }

  if (zone === 'Z') {
    return { kind: 'absolute', instant: new Date(wallAsUtcMs(wall)), offsetMinutes: diff };
  }
  if (zone !== undefined) {
    const offset = parseUtcOffset(zone);
    if (offset === null) return null;
    return { kind: 'absolute', instant: new Date(wallAsUtcMs(wall) - offset * 60_000), offsetMinutes: offset };
  }
  if (diff !== null) return { kind: 'absolute', instant: wallClockToInstant(wall, diff), offsetMinutes: diff };
  return { kind: 'local', wall };
}

/** The instant a wall clock denotes at a fixed offset (minutes east of UTC). */
export function wallClockToInstant(wall: WallClock, offsetMinutes: number): Date {
  return new Date(wallAsUtcMs(wall) - offsetMinutes * 60_000);
}

/** `+03:00` → 180, `-05:00` → −300, `Z` → 0; `+0300` is accepted too. */
export function parseUtcOffset(value: string): number | null {
  if (value === 'Z') return 0;
  const match = OFFSET.exec(value);
  if (!match) return null;
  const [, sign, h, m] = match;
  const minutes = Number(h) * 60 + Number(m);
  if (Number(m) > 59 || minutes > MAX_OFFSET_MINUTES) return null;
  return sign === '-' ? -minutes : minutes;
}

/** 180 → `+03:00`, 0 → `+00:00`. */
export function formatUtcOffset(offsetMinutes: number): string {
  assertOffset(offsetMinutes);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/**
 * `2026-09-28T00:32:37+03:00` — the form the terminal itself uses (recon В12:
 * `localTime` with an offset is accepted and read back correctly).
 * Milliseconds are dropped (truncated): the devices speak whole seconds.
 */
export function formatIsapiDateTime(instant: Date, offsetMinutes: number): string {
  return formatIsapiLocalDateTime(instant, offsetMinutes) + formatUtcOffset(offsetMinutes);
}

/**
 * `2026-09-28T00:32:37` — local wall clock at the given offset, no suffix.
 * `UserInfo.Valid` accepts only this form (recon В8: with an offset — refused).
 */
export function formatIsapiLocalDateTime(instant: Date, offsetMinutes: number): string {
  assertOffset(offsetMinutes);
  const ms = instant.getTime();
  if (!Number.isFinite(ms)) throw new RangeError('formatIsapiLocalDateTime: invalid Date');
  // Shift, then read the UTC fields: the result never depends on process.env.TZ.
  const shifted = new Date(Math.floor(ms / 1000) * 1000 + offsetMinutes * 60_000);
  const year = shifted.getUTCFullYear();
  if (year < 0 || year > 9999) throw new RangeError('formatIsapiLocalDateTime: year out of range');
  return (
    `${String(year).padStart(4, '0')}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}` +
    `T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`
  );
}

// ---------------------------------------------------------------- device time zone

export type DeviceTimeZone = {
  /** Minutes EAST of UTC — the sign of `+03:00`, not of the POSIX string. */
  offsetMinutes: number;
  /** The string carries DST rules (`…DST01:00:00,M3.5.0/…`); `offsetMinutes` is the standard one. */
  hasDst: boolean;
};

// POSIX TZ: name, then the offset WEST of UTC — `CST-3:00:00` is UTC+3.
// Name: 3+ letters (the device always writes `CST`, whatever the zone).
const POSIX_ZONE = /^([A-Za-z]{3,})([+-]?)(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?(.*)$/;

/**
 * Parses `System/time` `timeZone`. The sign is inverted relative to ISO
 * offsets — checked on the terminal both ways (recon В12): `CST-3:00:00` →
 * `+03:00`, `CST-2:00:00` → `+02:00`, `CST+5:00:00` → `-05:00`.
 */
export function parseDeviceTimeZone(value: string): DeviceTimeZone | null {
  const match = POSIX_ZONE.exec(value.trim());
  if (!match) return null;
  const [, , sign, h, m = '0', s = '0', rest = ''] = match;
  // An offset with seconds cannot be written as ±hh:mm; POSIX caps hours at 24.
  if (Number(h) > 24 || Number(m) > 59 || Number(s) !== 0) return null;
  const west = Number(h) * 60 + Number(m);
  if (west > MAX_OFFSET_MINUTES) return null;
  const offsetMinutes = sign === '-' ? west : -west;
  // Anything after the offset is DST: a name, optional offset, and rules.
  const hasDst = rest !== '';
  if (hasDst && !/^[A-Za-z]{3,}/.test(rest)) return null;
  return { offsetMinutes: offsetMinutes === 0 ? 0 : offsetMinutes, hasDst };
}

/**
 * Builds the `timeZone` value for a fixed offset, no DST rules (the plan sets
 * a fixed current offset — «Время»). `+03:00` → `CST-3:00:00`.
 *
 * Offset 0 is written `CST+0:00:00`; a zero offset was not tried on the
 * terminal (recon В12 checked +3, +2 and −5) — POSIX reads both signs of zero
 * the same, and no site of this system is in UTC+0.
 */
export function formatDeviceTimeZone(offsetMinutes: number): string {
  assertOffset(offsetMinutes);
  const sign = offsetMinutes > 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  return `CST${sign}${Math.floor(abs / 60)}:${pad2(abs % 60)}:00`;
}

// ---------------------------------------------------------------- helpers

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function assertOffset(offsetMinutes: number): void {
  if (!Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) > MAX_OFFSET_MINUTES) {
    throw new RangeError('UTC offset must be whole minutes within ±18:00');
  }
}

function wallAsUtcMs(wall: WallClock): number {
  // Date.UTC maps years 0–99 to 1900–1999; setUTCFullYear does not.
  const date = new Date(Date.UTC(2000, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second, wall.millisecond));
  date.setUTCFullYear(wall.year);
  return date.getTime();
}

function isValidWallClock(wall: WallClock): boolean {
  if (wall.month < 1 || wall.month > 12 || wall.day < 1) return false;
  // 24:00:00 is legal in ISO 8601 but not in any ISAPI date-time we read
  // (it appears only in week-plan `endTime`, which is a time, not a date-time).
  if (wall.hour > 23 || wall.minute > 59 || wall.second > 59) return false;
  const daysInMonth = new Date(Date.UTC(2000, wall.month, 0)).getUTCDate();
  const leap = wall.year % 4 === 0 && (wall.year % 100 !== 0 || wall.year % 400 === 0);
  const limit = wall.month === 2 ? (leap ? 29 : 28) : daysInMonth;
  return wall.day <= limit;
}
