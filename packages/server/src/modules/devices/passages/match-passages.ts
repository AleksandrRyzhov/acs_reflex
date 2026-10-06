/**
 * Passage confirmation by the door sensor (ADR-0024) — the pure part: which
 * passages a run of the device's log confirms, which it declares abandoned.
 *
 * - A passage is confirmed by a «door opened» (sensor) within its window —
 *   the lock's open time plus a margin — counted from the passage.
 * - An opening belongs to an unclaimed cause before it within the window — a
 *   passage, the exit button, a remote open: the LATEST at a door (presented,
 *   changed their mind, the next one walked through — the second one's), the
 *   EARLIEST at a turnstile (a queue). An exit button pressed after a passage
 *   takes the opening at a door.
 * - One opening confirms one passage; a passage is confirmed once.
 * - A passage whose window is over in a log read completely past it, with no
 *   opening of its own, is abandoned. Still open — it waits (`nextDueAt`).
 *
 * The order is the log's: time, then the terminal's number within a second
 * (times are whole seconds; the numbers of one epoch grow with time).
 */

export type MatchEventKind = 'passage' | 'cause' | 'doorOpened';

export type MatchEvent = {
  readonly kind: MatchEventKind;
  readonly occurredAt: Date;
  readonly serialNo: bigint;
};

export type MatchInput = {
  /** Passages, causes and openings of the device in the period, in any order. */
  readonly events: readonly MatchEvent[];
  /** Passages already decided (`eventKey`): they neither wait nor take an opening again. */
  readonly decided: ReadonlySet<string>;
  /** Openings already used by a confirmed passage (`eventKey`). */
  readonly usedDoors: ReadonlySet<string>;
  /** The lock's open time plus the margin. */
  readonly windowMs: number;
  /** After the window, how long the log may still bring the opening (late log writes, clock skew). */
  readonly settleMs: number;
  /** The device's log is read completely up to this instant; `null` — not known yet. */
  readonly completeUntil: Date | null;
  /**
   * Whose opening it is when two waited for it: `latest` — a door (presented,
   * changed their mind, the next one went through); `earliest` — a turnstile
   * (a queue: the one recognised first turns it first).
   */
  readonly order: 'latest' | 'earliest';
};

export type MatchResult = {
  readonly confirmed: readonly { readonly passage: MatchEvent; readonly door: MatchEvent }[];
  readonly abandoned: readonly MatchEvent[];
  /** When the earliest passage still waiting may be judged; `null` — none waits. */
  readonly nextDueAt: Date | null;
};

export function eventKey(event: { readonly occurredAt: Date; readonly serialNo: bigint }): string {
  return `${event.occurredAt.getTime()}:${event.serialNo}`;
}

export function matchPassages(input: MatchInput): MatchResult {
  const ordered = [...input.events].sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || (a.serialNo < b.serialNo ? -1 : a.serialNo > b.serialNo ? 1 : 0),
  );

  // Causes seen so far that have not taken an opening; a decided passage has
  // nothing left to take (its opening, if any, is among `usedDoors`).
  const open: MatchEvent[] = [];
  const confirmed: { passage: MatchEvent; door: MatchEvent }[] = [];
  const confirmedKeys = new Set<string>();

  for (const event of ordered) {
    if (event.kind !== 'doorOpened') {
      if (event.kind === 'cause' || !input.decided.has(eventKey(event))) open.push(event);
      continue;
    }
    if (input.usedDoors.has(eventKey(event))) continue;

    // Causes whose window is over can take no opening any more.
    while (open.length > 0 && event.occurredAt.getTime() - open[0]!.occurredAt.getTime() > input.windowMs) open.shift();
    if (open.length === 0) continue;
    const cause = input.order === 'latest' ? open.pop()! : open.shift()!;
    if (cause.kind === 'passage') {
      confirmed.push({ passage: cause, door: event });
      confirmedKeys.add(eventKey(cause));
    }
  }

  const abandoned: MatchEvent[] = [];
  let nextDueAt: number | null = null;
  for (const event of ordered) {
    if (event.kind !== 'passage') continue;
    const key = eventKey(event);
    if (input.decided.has(key) || confirmedKeys.has(key)) continue;
    const dueAt = event.occurredAt.getTime() + input.windowMs + input.settleMs;
    if (input.completeUntil !== null && dueAt <= input.completeUntil.getTime()) abandoned.push(event);
    else if (nextDueAt === null || dueAt < nextDueAt) nextDueAt = dueAt;
  }

  return { confirmed, abandoned, nextDueAt: nextDueAt === null ? null : new Date(nextDueAt) };
}
