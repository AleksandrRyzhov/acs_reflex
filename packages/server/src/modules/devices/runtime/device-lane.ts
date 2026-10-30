import { IsapiError } from '../isapi/isapi-errors';

/**
 * Priority classes of a device's queue, highest first (stage2 plan,
 * «Архитектура», DeviceLane):
 * - `door`     — door control: an operator is standing at the door;
 * - `revoke`   — taking access away (principle 6: revoked before granted);
 * - `events`   — AcsEvent pages;
 * - `settings` — time, door/terminal settings, identity and the operator's probe;
 * - `apply`    — adding and changing people, cards, templates;
 * - `bulk`     — photos and deep reconciliation.
 */
export type LanePriority = 'door' | 'revoke' | 'events' | 'settings' | 'apply' | 'bulk';

const RANK: Readonly<Record<LanePriority, number>> = {
  door: 0,
  revoke: 1,
  events: 2,
  settings: 3,
  apply: 4,
  bulk: 5,
};

/**
 * The best rank aging can lift a task to. Aging exists so that nothing
 * starves, not to overtake the classes that carry safety: a photo that has
 * waited long goes before event pages, but never before a revocation or the
 * door ("отзыв доступа ≤ 5 с даже при заливке тысяч фото").
 */
const AGING_FLOOR = RANK.events;

/**
 * - `main`     — the lane's one request in flight;
 * - `reserved` — the door's own slot: taken only by `door` tasks while `main`
 *   is busy, so a 20-second face capture does not hold up "open the door".
 *
 * The two slots run AT ONCE, so a reserved-slot task must use its own digest
 * context (ADR-0012, п. 3: requests in one context go one at a time).
 */
export type LaneSlot = 'main' | 'reserved';

export type LaneTaskContext = {
  /** Aborted when the lane closes (shutdown, device removed): pass it to every request. */
  signal: AbortSignal;
  slot: LaneSlot;
};

export type LaneTask<T> = (context: LaneTaskContext) => Promise<T>;

/**
 * Starts a task or refuses it (`undefined`) — `BackgroundWork.run`, so that
 * shutdown waits for what a lane has started.
 */
export type LaneRunner = <T>(task: () => Promise<T>) => Promise<T> | undefined;

export type DeviceLaneOptions = {
  agingStepMs: number;
  runner?: LaneRunner;
  now?: () => number;
};

type Entry = {
  priority: LanePriority;
  enqueuedAt: number;
  start: (slot: LaneSlot) => void;
  reject: (reason: unknown) => void;
};

/**
 * The queue of one device: one request in flight, reads included (plan,
 * DeviceLane). The terminal accepts parallel requests (ADR-0011, п. 3); the
 * queue is about priorities and the digest context, not the protocol.
 *
 * The lane orders work and nothing else: retries, backoff and pauses by error
 * class belong to its callers (connection, step 94; sync, step 112), which
 * know whether a failure is worth repeating. A failed task just ends — its
 * caller gets the error, the next task starts.
 */
export class DeviceLane {
  private readonly queue: Entry[] = [];
  private readonly busy: Record<LaneSlot, boolean> = { main: false, reserved: false };
  private readonly abort = new AbortController();
  private readonly now: () => number;
  private readonly runner: LaneRunner;

  constructor(
    readonly deviceId: string,
    private readonly options: DeviceLaneOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.runner = options.runner ?? ((task) => task());
  }

  get closed(): boolean {
    return this.abort.signal.aborted;
  }

  /** Nothing running and nothing waiting. */
  get idle(): boolean {
    return !this.busy.main && !this.busy.reserved && this.queue.length === 0;
  }

  get queued(): number {
    return this.queue.length;
  }

  /**
   * Queues a task; resolves or rejects with the task's own outcome.
   *
   * `options.signal` — the caller's own cancel (step 219: the operator left a
   * capture, or it waited too long for its turn): while the task waits, it is
   * taken off the queue and rejected as `aborted`; once it runs, the task's
   * signal fires with it.
   */
  run<T>(priority: LanePriority, task: LaneTask<T>, options: { signal?: AbortSignal } = {}): Promise<T> {
    if (this.closed) return Promise.reject(laneClosed());
    const own = options.signal;
    if (own?.aborted) return Promise.reject(withdrawn());

    return new Promise<T>((resolve, reject) => {
      const withdraw = (): void => {
        const at = this.queue.indexOf(entry);
        if (at < 0) return;
        this.queue.splice(at, 1);
        reject(withdrawn());
      };
      const entry: Entry = {
        priority,
        enqueuedAt: this.now(),
        reject,
        start: (slot) => {
          own?.removeEventListener('abort', withdraw);
          const signal = own ? AbortSignal.any([this.abort.signal, own]) : this.abort.signal;
          const started = this.runner(() => task({ signal, slot }));
          if (!started) {
            // The runner refused: shutdown began between queueing and starting.
            this.busy[slot] = false;
            reject(laneClosed());
            return;
          }
          // The slot is freed before the caller hears back: whoever awaits
          // the task sees the lane already moved on.
          const free = (): void => {
            this.busy[slot] = false;
            this.pump();
          };
          started.then(
            (value) => {
              free();
              resolve(value);
            },
            (error: unknown) => {
              free();
              reject(error);
            },
          );
        },
      };
      own?.addEventListener('abort', withdraw, { once: true });
      this.queue.push(entry);
      this.pump();
    });
  }

  /**
   * Aborts the tasks in flight (their signal) and rejects the queued ones.
   * Waiting for the aborted ones is the runner's `stop()`, with its deadline.
   */
  close(): void {
    if (this.closed) return;
    this.abort.abort(laneClosed());
    for (const entry of this.queue.splice(0)) entry.reject(laneClosed());
  }

  private pump(): void {
    if (this.closed) return;
    if (!this.busy.main) {
      const next = this.take(() => true);
      if (next) this.start(next, 'main');
    }
    if (this.busy.main && !this.busy.reserved) {
      const door = this.take((entry) => entry.priority === 'door');
      if (door) this.start(door, 'reserved');
    }
  }

  private start(entry: Entry, slot: LaneSlot): void {
    this.busy[slot] = true;
    entry.start(slot);
  }

  /** Removes and returns the best eligible task: lowest aged rank, then oldest. */
  private take(eligible: (entry: Entry) => boolean): Entry | undefined {
    const now = this.now();
    let best: Entry | undefined;
    let bestRank = Infinity;
    for (const entry of this.queue) {
      if (!eligible(entry)) continue;
      const rank = this.agedRank(entry, now);
      // Strictly less: the queue is in arrival order, so on a tie the older one stays.
      if (rank < bestRank) {
        best = entry;
        bestRank = rank;
      }
    }
    if (best) this.queue.splice(this.queue.indexOf(best), 1);
    return best;
  }

  private agedRank(entry: Entry, now: number): number {
    const base = RANK[entry.priority];
    if (base <= AGING_FLOOR) return base;
    const steps = Math.floor((now - entry.enqueuedAt) / this.options.agingStepMs);
    return Math.max(AGING_FLOOR, base - steps);
  }
}

/**
 * The lane is closed (shutdown, device removed or disabled). An IsapiError, so
 * callers handle it like any transport failure: `aborted` — for an operator it
 * is "no answer" (toDeviceException), for background work a transient failure.
 */
function laneClosed(): IsapiError {
  return new IsapiError({ kind: 'aborted', errorClass: 'transient', method: 'QUEUE', path: '/' });
}

/** The caller's own signal took the task off the queue before it started (step 219). */
function withdrawn(): IsapiError {
  return new IsapiError({ kind: 'aborted', errorClass: 'transient', method: 'QUEUE', path: '/' });
}
