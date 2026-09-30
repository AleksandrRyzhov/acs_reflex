import { MAX_INTERVALS_PER_DAY, MINUTES_PER_DAY, type IntervalLike } from '@reflex/shared';

/**
 * Schedule → week plan and template of one access group on one device
 * (step 107; stage2 plan, «Желаемое состояние»; ADR-0011, item 14; ADR-0018).
 *
 * One number serves both: week plan N, and template N pointing at it (the
 * allocator of step 106 hands the number out).
 */

/** ISO weekday (1 — Monday, `schedule_intervals.weekday`) → ISAPI `week`. */
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export type IsapiWeekday = (typeof WEEKDAYS)[number];

/**
 * Segments of a day. The system's own limit (8 a day — stage 1 took it from
 * Hikvision week plans) and the terminal's (`WeekPlanCfg.id` 1–8, recon
 * `weekPlan-capabilities.json`) are the same number, and `device_capabilities`
 * does not keep it: a schedule that fits the database fits the terminal.
 */
const SEGMENTS_PER_DAY = MAX_INTERVALS_PER_DAY;

export interface WeekPlanSegment {
  readonly week: IsapiWeekday;
  readonly id: number;
  readonly enable: boolean;
  readonly TimeSegment: { readonly beginTime: string; readonly endTime: string };
}

export interface TerminalWeekPlan {
  readonly UserRightWeekPlanCfg: { readonly enable: true; readonly WeekPlanCfg: readonly WeekPlanSegment[] };
}

export interface TerminalPlanTemplate {
  readonly UserRightPlanTemplate: {
    readonly enable: true;
    readonly templateName: string;
    readonly weekPlanNo: number;
    readonly holidayGroupNo: '';
  };
}

/**
 * Intervals of one weekday, sorted, with touching ones joined: 08–12 and 12–18
 * become 08–18. The terminal takes touching segments (recon В7), but one
 * segment is the same access in fewer slots — and a schedule saved in pieces
 * does not run into the 8-a-day limit. Overlapping ones (the form does not
 * allow them, the terminal refuses them) are joined the same way: access in
 * the union is exactly what the two intervals meant.
 */
export function mergeDayIntervals(intervals: readonly IntervalLike[]): Array<{ startMinute: number; endMinute: number }> {
  const sorted = intervals
    .map((interval) => {
      assertInterval(interval);
      return { startMinute: interval.startMinute, endMinute: interval.endMinute };
    })
    .sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);

  const merged: Array<{ startMinute: number; endMinute: number }> = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && interval.startMinute <= last.endMinute) {
      last.endMinute = Math.max(last.endMinute, interval.endMinute);
    } else {
      merged.push(interval);
    }
  }
  return merged;
}

/**
 * The week plan with ALL 56 slots: a PUT replaces the plan as a whole, so a
 * day left out is not "unchanged" but erased (recon В7). An empty schedule is
 * a plan with nothing enabled — no access, not "always".
 */
export function buildWeekPlan(intervals: readonly IntervalLike[]): TerminalWeekPlan {
  const slots: WeekPlanSegment[] = [];
  WEEKDAYS.forEach((week, index) => {
    const day = mergeDayIntervals(intervals.filter((interval) => interval.weekday === index + 1));
    if (day.length > SEGMENTS_PER_DAY) {
      throw new RangeError(`${week} has ${day.length} segments, the week plan takes ${SEGMENTS_PER_DAY}`);
    }
    for (let id = 1; id <= SEGMENTS_PER_DAY; id++) {
      const segment = day[id - 1];
      slots.push({
        week,
        id,
        enable: segment !== undefined,
        // An unused slot as the terminal writes it back (recon, plans/weekPlan-1.json).
        TimeSegment: {
          beginTime: segment === undefined ? '00:00:00' : formatSegmentTime(segment.startMinute),
          endTime: segment === undefined ? '00:00:00' : formatSegmentTime(segment.endMinute),
        },
      });
    }
  });
  return { UserRightWeekPlanCfg: { enable: true, WeekPlanCfg: slots } };
}

/**
 * Template N on week plan N, no holidays.
 *
 * The name is ours and fixed — `reflex-N`, not the group's name:
 * - renaming a group then does not rewrite a template on 40 terminals, and the
 *   template's hash is its intervals alone (plan, «Сверка в SQL»);
 * - a group name does not fit: the limit is 32 BYTES (recon В7, 16 Cyrillic
 *   letters), and a cut name is no help to whoever reads the terminal's menu;
 * - the prefix tells our templates from the factory ones (1 and 2) and from
 *   whatever another program left there.
 * ASCII: 11 bytes at most for a four-digit number, within any limit.
 */
export function buildPlanTemplate(templateNo: number): TerminalPlanTemplate {
  if (!Number.isSafeInteger(templateNo) || templateNo < 1) throw new RangeError('templateNo must be a positive integer');
  return {
    UserRightPlanTemplate: { enable: true, templateName: `reflex-${templateNo}`, weekPlanNo: templateNo, holidayGroupNo: '' },
  };
}

/**
 * Minutes from midnight → `HH:MM:SS`. 1440 is `24:00:00` — the end of the day
 * as the terminal writes it (recon В7; `23:59:59` would lose the last second).
 */
export function formatSegmentTime(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MINUTES_PER_DAY) {
    throw new RangeError('minutes must be an integer within 0..1440');
  }
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
}

// The CHECKs of `schedule_intervals` guarantee this; a row that breaks it
// would reach the terminal as a bare `badJsonContent` (ADR-0011, item 6).
function assertInterval(interval: IntervalLike): void {
  if (!Number.isInteger(interval.weekday) || interval.weekday < 1 || interval.weekday > 7) {
    throw new RangeError('weekday must be 1..7');
  }
  formatSegmentTime(interval.startMinute);
  formatSegmentTime(interval.endMinute);
  if (interval.startMinute >= interval.endMinute) throw new RangeError('interval must start before it ends');
}
