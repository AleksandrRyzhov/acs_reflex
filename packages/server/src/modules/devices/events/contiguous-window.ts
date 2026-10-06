/**
 * The cursor of an `AcsEvent` search (step 100; ADR-0011, п. 7; ADR-0016).
 *
 * The terminal returns its log sorted by TIME, not by serial number: within
 * one second numbers come out of order, after a clock correction a whole
 * stretch does, and N may arrive a page after N + 2. So the cursor is the
 * greatest number of the CONTIGUOUS prefix of what was received, never the
 * maximum of a page. What arrived above a hole waits here, in memory, until
 * the hole fills — it is not written: every terminal row in `events` has a
 * number at or below the committed cursor, so a page read twice never
 * produces a second row, whatever `occurred_at` it would get (ADR-0015, п. 7).
 *
 * Pure: the ingestion (device-events.ts) decides when a hole is a real loss.
 */
export class ContiguousWindow<T> {
  private readonly pending = new Map<bigint, T>();
  private min: bigint | null = null;
  private max: bigint | null = null;

  constructor(private position: bigint) {}

  /** The greatest serial of the contiguous prefix — the cursor. */
  get cursor(): bigint {
    return this.position;
  }

  /** Received numbers waiting above a hole. */
  get pendingCount(): number {
    return this.pending.size;
  }

  get minPending(): bigint | null {
    return this.min;
  }

  get maxPending(): bigint | null {
    return this.max;
  }

  /**
   * Takes a received event. At or below the cursor — already committed (a
   * page read again, or an event repeated by the terminal): ignored. The
   * same number twice keeps the first.
   */
  add(serialNo: bigint, item: T): void {
    if (serialNo <= this.position || this.pending.has(serialNo)) return;
    this.pending.set(serialNo, item);
    if (this.min === null || serialNo < this.min) this.min = serialNo;
    if (this.max === null || serialNo > this.max) this.max = serialNo;
  }

  /** The number was received: committed (at or below the cursor) or waiting above a hole. */
  holds(serialNo: bigint): boolean {
    return serialNo <= this.position || this.pending.has(serialNo);
  }

  /** Removes the run that continues the cursor and moves the cursor past it; in serial order. */
  drain(): T[] {
    const out: T[] = [];
    for (;;) {
      const next = this.position + 1n;
      const item = this.pending.get(next);
      if (item === undefined) break;
      this.pending.delete(next);
      out.push(item);
      this.position = next;
    }
    if (out.length > 0) this.recomputeBounds();
    return out;
  }

  /**
   * Declares the numbers below the lowest waiting one lost: the cursor jumps
   * to just below it. Returns the skipped range, or `null` when nothing waits.
   * The caller drains afterwards.
   */
  skipHole(): { from: bigint; to: bigint } | null {
    if (this.min === null) return null;
    const hole = { from: this.position + 1n, to: this.min - 1n };
    this.position = hole.to;
    return hole;
  }

  private recomputeBounds(): void {
    this.min = null;
    this.max = null;
    for (const serialNo of this.pending.keys()) {
      if (this.min === null || serialNo < this.min) this.min = serialNo;
      if (this.max === null || serialNo > this.max) this.max = serialNo;
    }
  }
}
