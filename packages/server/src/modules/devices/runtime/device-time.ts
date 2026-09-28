/**
 * Pure part of the device clock check (step 97; stage2 plan, «Время»; ADR-0014):
 * what the terminal's `System/time` says, whether it needs setting, and the
 * body that sets it. No I/O here — DeviceClocks does the exchange.
 */
import { el, serializeXml, type XmlElement } from '../isapi/xml';
import {
  formatDeviceTimeZone,
  formatIsapiDateTime,
  parseDeviceTimeZone,
  parseIsapiDateTime,
  wallClockToInstant,
  type DeviceTimeZone,
} from '../isapi/time';

export type DeviceTimeReading = {
  /** The terminal's clock; `null` — `localTime` missing or unreadable. */
  instant: Date | null;
  /** `manual` / `NTP` as reported; `null` — not reported. */
  timeMode: string | null;
  /** `null` — `timeZone` missing or not a POSIX string we understand. */
  zone: DeviceTimeZone | null;
};

/** Reads `GET /ISAPI/System/time` (recon В12: XML only, `localTime` with an offset). */
export function readDeviceTime(root: XmlElement): DeviceTimeReading {
  const zoneText = root.childText('timeZone')?.trim();
  const zone = zoneText ? parseDeviceTimeZone(zoneText) : null;
  const modeText = root.childText('timeMode')?.trim();

  let instant: Date | null = null;
  const localTime = root.childText('localTime')?.trim();
  const parsed = localTime ? parseIsapiDateTime(localTime) : null;
  if (parsed?.kind === 'absolute') instant = parsed.instant;
  // No offset in the string: the device's wall clock, in the device's own zone.
  else if (parsed?.kind === 'local' && zone !== null) instant = wallClockToInstant(parsed.wall, zone.offsetMinutes);

  return { instant, timeMode: modeText ? modeText : null, zone };
}

/**
 * Whether the terminal gets a `PUT`: the clock is off by more than the
 * tolerance, or the zone is not the server's fixed current offset (a different
 * offset, DST rules — the plan sets a fixed offset without them), or the zone
 * is unreadable.
 *
 * `NTP` mode alone is not a reason: a terminal on NTP that keeps the server's
 * time needs no write (SD wear is on the server side, but a needless write is
 * still a needless request). When a write is due, it switches to `manual`.
 */
export function clockNeedsUpdate(
  reading: DeviceTimeReading,
  skewMs: number,
  serverOffsetMinutes: number,
  maxSkewMs: number,
): boolean {
  if (Math.abs(skewMs) > maxSkewMs) return true;
  if (reading.zone === null || reading.zone.hasDst) return true;
  return reading.zone.offsetMinutes !== serverOffsetMinutes;
}

/**
 * The `PUT /ISAPI/System/time` body: read-modify-write of what the terminal
 * returned, so fields we do not manage (other firmware may have more) go back
 * as they were. `localTime` carries the offset — the form the terminal reads
 * back correctly (ADR-0011, п. 19).
 */
export function buildTimeUpdate(current: XmlElement, now: Date, offsetMinutes: number): string {
  setChild(current, 'timeMode', 'manual');
  setChild(current, 'localTime', formatIsapiDateTime(now, offsetMinutes));
  setChild(current, 'timeZone', formatDeviceTimeZone(offsetMinutes));
  return serializeXml(current);
}

function setChild(parent: XmlElement, name: string, value: string): void {
  const existing = parent.child(name);
  if (existing) existing.setText(value);
  else parent.children.push(el(name, value));
}

/**
 * The server's fixed current offset, minutes east of UTC. No DST rules go to
 * the terminal (none in BY and RU); the tick notices a change and sets it again.
 */
export function serverUtcOffsetMinutes(at: number): number {
  const offset = -new Date(at).getTimezoneOffset();
  // -0 → 0: formatDeviceTimeZone and comparisons treat them alike, JSON does not.
  return offset === 0 ? 0 : offset;
}

/** Median; `null` for an empty list. For an even count — the mean of the two middle values. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
