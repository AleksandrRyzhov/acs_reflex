/**
 * `POST /ISAPI/AccessControl/AcsEvent` — the conditions ingestion sends and
 * the page it reads back (step 100; stage2 plan, «События устройств»;
 * ADR-0011, п. 7). Pure: the requests go through the device's lane.
 *
 * What the terminal requires (recon В4): `major`/`minor` always (`0, 0` —
 * everything; no filter on the device, or a gap in the numbers could not be
 * told from a filtered-out event); `beginSerialNo` only with `endSerialNo`.
 */
import { formatIsapiDateTime } from '../isapi/time';

export const ACS_EVENT_PATH = '/ISAPI/AccessControl/AcsEvent?format=json';

/** The terminal's upper bound of `endSerialNo` (AcsEvent capabilities, recon В4). */
export const ACS_EVENT_MAX_SERIAL = 3_000_000_000n;

/**
 * The end of a time-bounded search: the last moment ISAPI dates reach
 * (`Valid` range of the terminal, recon В8). "Everything since", without
 * guessing how far the device's own clock may run ahead.
 */
const SEARCH_TIME_END = new Date(Date.UTC(2037, 11, 31, 23, 59, 59));

export type AcsEventCond = Record<string, string | number | boolean>;

/** Every event from `from` on, oldest by time first. */
export function serialRangeCond(from: bigint, pageSize: number): AcsEventCond {
  return {
    major: 0,
    minor: 0,
    // Numbers, not strings: the terminal parses them as JSON integers.
    beginSerialNo: Number(from),
    endSerialNo: Number(ACS_EVENT_MAX_SERIAL),
    maxResults: pageSize,
  };
}

/** Is there any event numbered `from` or above — one row is enough. */
export function existsFromCond(from: bigint): AcsEventCond {
  return serialRangeCond(from, 1);
}

/** The newest events by time: their greatest number is the head of the log. */
export function newestCond(pageSize: number): AcsEventCond {
  return { major: 0, minor: 0, timeReverseOrder: true, maxResults: pageSize };
}

/** Events since `since`, oldest by time first. UTC with an offset (`+00:00`): the terminal accepts it (recon В4). */
export function sinceCond(since: Date, pageSize: number): AcsEventCond {
  return {
    major: 0,
    minor: 0,
    startTime: formatIsapiDateTime(since, 0),
    endTime: formatIsapiDateTime(SEARCH_TIME_END, 0),
    maxResults: pageSize,
  };
}

export function searchBody(searchId: string, position: number, cond: AcsEventCond): string {
  return JSON.stringify({ AcsEventCond: { searchID: searchId, searchResultPosition: position, ...cond } });
}

export type AcsEventPage = {
  /** `MORE` — another page follows; `OK` / `NO MATCH` — the search is complete. */
  more: boolean;
  totalMatches: number;
  /** Raw `InfoList` items — device data, read by normalizeAcsEvent. */
  items: unknown[];
};

/**
 * The page, or `null` when the answer is not an `AcsEvent` result at all
 * (the caller reports `badResponse`). A missing `InfoList` is an empty page:
 * the terminal omits it on `NO MATCH`.
 */
export function parseAcsEventPage(body: unknown): AcsEventPage | null {
  if (!isRecord(body) || !isRecord(body.AcsEvent)) return null;
  const result = body.AcsEvent;
  const items = Array.isArray(result.InfoList) ? result.InfoList : [];
  const total = typeof result.totalMatches === 'number' && Number.isSafeInteger(result.totalMatches) ? result.totalMatches : items.length;
  // An empty page with MORE would loop forever: it ends the search.
  return { more: result.responseStatusStrg === 'MORE' && items.length > 0, totalMatches: total, items };
}

/** The serial number of a raw item, when it is readable. */
export function rawSerialNo(item: unknown): bigint | null {
  if (!isRecord(item)) return null;
  const value = item.serialNo;
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 1 ? BigInt(number) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
