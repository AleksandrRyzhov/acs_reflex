/**
 * Template numbers of one device (step 106; stage2 plan, «Состояние
 * синхронизации»): which access group holds which number, pure logic over the
 * rows of `device_templates`. The database work is in DeviceTemplateAllocator.
 *
 * A number is taken while its row exists. A group that left the device (or has
 * nobody left in it) does not lose the number at once — the row goes
 * `retiring` and stays until the template is switched off on the terminal and
 * nobody applied references it (step 112, phase 7). Until then the group may
 * come back and gets the same number again: the terminal still holds its
 * template, no second number is spent.
 */

export type TemplateState = 'active' | 'retiring';

/** One `device_templates` row as the allocator needs it. */
export interface TemplateRow {
  readonly templateNo: number;
  readonly accessGroupId: string | null;
  readonly state: TemplateState;
  /** `applied_hash` is set — the template was written to the terminal. */
  readonly applied: boolean;
  /** Some `device_personas.applied_template_no` points here. */
  readonly referenced: boolean;
}

/** Usable numbers from `device_capabilities`, factory ones already excluded. */
export interface TemplateNoRange {
  readonly first: number;
  readonly last: number;
}

export interface TemplateRowUpdate {
  readonly templateNo: number;
  readonly state: TemplateState;
  readonly accessGroupId: string | null;
  /**
   * Forget what was written: a reactivated template may have been switched
   * off on the terminal already (phase 7 crashed before releasing the row),
   * and a stale hash would say «nothing to write».
   */
  readonly resetApplied: boolean;
}

export interface TemplateAllocationPlan {
  /** Rows that change, applied before `release` and `create`. */
  readonly update: readonly TemplateRowUpdate[];
  /** Rows to delete: numbers free again. */
  readonly release: readonly number[];
  readonly create: ReadonlyArray<{ templateNo: number; accessGroupId: string }>;
  /** Group → number after the plan, for every wanted group that got one. */
  readonly assigned: ReadonlyMap<string, number>;
  /** Wanted groups left without a number, in the order they were asked for. */
  readonly exhausted: readonly string[];
}

/**
 * @param wanted groups that must have a template on the device, in priority
 *   order — when numbers run out, the tail is left without one.
 */
export function planTemplateAllocation(
  rows: readonly TemplateRow[],
  wanted: readonly string[],
  range: TemplateNoRange,
): TemplateAllocationPlan {
  const wantedSet = new Set(wanted);
  const inRange = (no: number) => no >= range.first && no <= range.last;

  const update: TemplateRowUpdate[] = [];
  const kept: TemplateRow[] = [];
  const assigned = new Map<string, number>();

  for (const row of rows) {
    const next = nextRow(row, wantedSet, inRange(row.templateNo));
    if (next.state !== row.state || next.accessGroupId !== row.accessGroupId) {
      update.push({ templateNo: row.templateNo, ...next, resetApplied: row.state === 'retiring' && next.state === 'active' });
    }
    if (next.state === 'active') assigned.set(next.accessGroupId!, row.templateNo);

    // Never written to the terminal and nobody applied points at it — there is
    // nothing to switch off there, the number is free right away.
    const releasable = next.state === 'retiring' && !row.applied && !row.referenced;
    if (!releasable) kept.push(row);
  }

  const release = rows.filter((row) => !kept.includes(row)).map((row) => row.templateNo);
  const taken = new Set(kept.map((row) => row.templateNo));
  const free: number[] = [];
  for (let no = range.first; no <= range.last; no++) if (!taken.has(no)) free.push(no);

  const create: Array<{ templateNo: number; accessGroupId: string }> = [];
  const exhausted: string[] = [];
  for (const accessGroupId of wanted) {
    if (assigned.has(accessGroupId)) continue;
    const templateNo = free.shift();
    if (templateNo === undefined) {
      exhausted.push(accessGroupId);
      continue;
    }
    create.push({ templateNo, accessGroupId });
    assigned.set(accessGroupId, templateNo);
  }

  return { update, release, create, assigned, exhausted };
}

function nextRow(
  row: TemplateRow,
  wanted: ReadonlySet<string>,
  inRange: boolean,
): { state: TemplateState; accessGroupId: string | null } {
  const group = row.accessGroupId;
  // A number outside the range (the new firmware reports a smaller one) is not
  // reused: the group, if still wanted, gets a new number, so the old row lets
  // the group go — the pair (device, group) is unique.
  if (!inRange) return { state: 'retiring', accessGroupId: group !== null && wanted.has(group) ? null : group };
  // The group was deleted (SET NULL) — nothing to come back.
  if (group === null) return { state: 'retiring', accessGroupId: null };
  return { state: wanted.has(group) ? 'active' : 'retiring', accessGroupId: group };
}
