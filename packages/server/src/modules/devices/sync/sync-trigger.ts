import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { DeviceCaptures } from '../capture/device-captures';
import { DeviceConnections } from '../connection/device-connections';
import type { RuntimeDevice } from '../devices.repository';
import { fetchable } from '../events/device-events';
import { DeviceDeepReconciler, type DeepReconcileAsk, type DeepReconcileOutcome } from './deep-reconcile';
import {
  DEVICE_SYNC_RUNNER,
  type DeviceSyncRunner,
  type SyncOutcome,
  type SyncReason,
  type SyncRequest,
} from './sync-runner';
import { isEmptySignal, syncSignalOf } from './sync-scope';

/** DI token of the trigger's timing (plan, «Эксплуатация»: constants with DI tokens). */
export const DEVICE_SYNC_TRIGGER_SETTINGS = Symbol('DEVICE_SYNC_TRIGGER_SETTINGS');

export type SyncTriggerSettings = {
  /**
   * A signal starts a round this much after the LAST signal of a burst: an
   * operator saving a card, then a pin, then a photo gets one round.
   */
  debounceMs: number;
  /**
   * …but no later than this after the FIRST one: a steady stream of edits
   * must not hold a revocation back (plan: "500 мс, не дольше 2 с").
   */
  maxDelayMs: number;
  /** A full reconcile at least this often, whatever the signals (plan: "страховка раз в 5 мин"). */
  safetyIntervalMs: number;
  /**
   * More employees than this waiting for a targeted round make it a full
   * one: a targeted query with thousands of ids costs more than the full
   * reconcile it avoids (ADR-0019: tens of ms per device for 5000).
   */
  targetedLimit: number;
  /** The night deep reconcile (step 117) starts at this local hour… */
  deepHour: number;
  /**
   * …plus a shift of up to this much, fixed per device (a hash of its id):
   * 40 terminals are not listed at once, and a device keeps its time across
   * restarts.
   */
  deepSpreadMs: number;
};

export const DEFAULT_SYNC_TRIGGER_SETTINGS: SyncTriggerSettings = {
  debounceMs: 500,
  maxDelayMs: 2_000,
  safetyIntervalMs: 5 * 60_000,
  targetedLimit: 500,
  deepHour: 2,
  deepSpreadMs: 3 * 60 * 60_000,
};

/** What is waiting for the device's next round. */
type Pending = {
  full: boolean;
  personaIds: Set<string>;
  hot: Set<string>;
  reason: SyncReason;
  /** A connection or the safety interval: start at once, no debounce. */
  urgent: boolean;
  /** The first signal of the burst — the cap of the debounce counts from it. */
  since: number;
  /** A deep reconcile goes before the round (step 117); a full round always follows it. */
  deep: DeepReconcileAsk | null;
};

type Entry = {
  /** The device as of the last tick while it can be synced; `null` — signals are dropped. */
  device: RuntimeDevice | null;
  running: Promise<void> | null;
  pending: Pending | null;
  timer: { handle: ReturnType<typeof setTimeout>; dueAt: number; fired: Promise<void>; fire: () => void } | null;
  /** `onlineSince` of the connection a round was asked for; `undefined` — none since it became syncable. */
  connectedFor: number | undefined;
  /** When the last full round started — the safety interval counts from it. */
  lastFullAt: number;
  /** A failure streak is logged once. */
  failing: boolean;
  /** A deep reconcile of the device is running (step 118: the status shows it). */
  deepRunning: boolean;
  /**
   * No round before this: the terminal failed transiently and the runner asked
   * for a pause (`retry`). A signal does not cut it short — the terminal is busy
   * or not answering, a revocation would fail the same way; a new connection does.
   */
  retryAt: number;
  /**
   * When the night deep reconcile of the device is due. The first one is the
   * next night after the device is first seen: a restart during the day does
   * not list every terminal at once.
   */
  deepDueAt: number;
};

type Ask = {
  full: boolean;
  personaIds: ReadonlySet<string>;
  reason: SyncReason;
  urgent: boolean;
  deep?: DeepReconcileAsk;
};

/**
 * When a device is synced (step 109; stage2 plan, «Когда запускается сверка»;
 * ADR-0020). Decides when and how much, and hands the round to the runner:
 *
 * - `audit.committed` — what the committed transaction touched (sync-scope):
 *   an employee — a targeted round on every device; a device — a full round
 *   of it; a group, a schedule, a bulk operation — a full round everywhere.
 *   Debounced: 500 ms after the last signal, 2 s after the first at most;
 * - every (re)connection — a full round at once: the terminal may have been
 *   changed, reset or replaced while we did not see it;
 * - the safety round — a full one every 5 min.
 *
 * - the deep reconcile (step 117, DeviceDeepReconciler) — at night, shifted
 *   per device; on every connection, if the terminal's people counter is not
 *   what the system wrote; on the operator's request. It runs in the device's
 *   round slot, before a full round.
 *
 * Employees from the signals are passed as `hot`: the round serves them first.
 * One round in flight per device; what comes during it is merged and starts
 * after it. A round cut by its budget asks for the next at once (`more`), a
 * transient failure — for the same after the device's pause (`retry`, step 112).
 * While the terminal captures a face or a card (step 124, DeviceCaptures), no
 * round of it starts; what is asked meanwhile waits for the capture to end.
 *
 * Only devices that can be synced as of the last tick: adopted, enabled,
 * online (the conditions of event ingestion — the same terminal we read). A
 * signal for any other is dropped: its round comes with the connection.
 */
@Injectable()
export class SyncTrigger implements OnModuleInit {
  private readonly logger = new Logger(SyncTrigger.name);
  private readonly entries = new Map<string, Entry>();
  private readonly work = new BackgroundWork();
  private unsubscribe: Unsubscribe | undefined;
  private unsubscribeCaptures: (() => void) | undefined;

  constructor(
    private readonly domainEvents: DomainEventsService,
    private readonly connections: DeviceConnections,
    @Inject(DEVICE_SYNC_RUNNER) private readonly runner: DeviceSyncRunner,
    private readonly deep: DeviceDeepReconciler,
    @Inject(DEVICE_SYNC_TRIGGER_SETTINGS) private readonly settings: SyncTriggerSettings,
    private readonly transient: TransientEventsPublisher,
    private readonly captures: DeviceCaptures,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.domainEvents.on('audit.committed', ({ entries }) => this.committed(entries));
    // A round held by a capture (see start) goes when it ends, on the usual debounce.
    this.unsubscribeCaptures = this.captures.onEnded((deviceId) => {
      const entry = this.entries.get(deviceId);
      if (entry && !entry.running) this.afterRound(entry);
    });
  }

  /**
   * One supervisor tick: notes which devices can be synced, starts the
   * connection and safety rounds that are due, and returns at once. `now`
   * decides what is due (tests move it); timers run on the real clock.
   */
  maintain(devices: readonly RuntimeDevice[], now: number = Date.now()): void {
    const ids = new Set(devices.map((device) => device.id));
    for (const [id, entry] of this.entries) {
      if (ids.has(id)) continue;
      this.cancelTimer(entry);
      this.entries.delete(id);
    }

    for (const device of devices) {
      const onlineSince = fetchable(device) ? this.connections.onlineSince(device.id) : null;
      if (onlineSince === null) {
        const known = this.entries.get(device.id);
        if (known) this.drop(known);
        continue;
      }
      const entry = this.entryOf(device.id, now);
      entry.device = device;
      if (now >= entry.deepDueAt) {
        entry.deepDueAt = nextDeepAt(device.id, now, this.settings);
        this.ask(entry, { full: true, personaIds: new Set(), reason: 'deep', urgent: true, deep: NIGHTLY }, Date.now());
      }
      if (entry.connectedFor !== onlineSince) {
        entry.connectedFor = onlineSince;
        entry.retryAt = 0;
        // Someone may have worked on the terminal while the line was down: the
        // counters read by this connect tell (the reconciler compares them).
        this.ask(entry, { full: true, personaIds: new Set(), reason: 'connected', urgent: true, deep: ON_COUNTS }, Date.now());
      } else if (now >= entry.lastFullAt + this.settings.safetyIntervalMs && !entry.running) {
        // Also the retry of a round that failed on the database: its request
        // waits in `pending` (restore) and this makes it start.
        this.ask(entry, { full: true, personaIds: new Set(), reason: 'safety', urgent: true }, Date.now());
      }
    }
  }

  /**
   * The operator asks for a deep reconcile (step 117). `false` — the device
   * cannot be synced now (offline, not adopted, disabled): nothing is queued.
   * Dropped with the device going offline, like a signal: the connection's
   * counters check comes instead.
   */
  requestDeep(deviceId: string, actor: DeepReconcileAsk['actor']): boolean {
    const entry = this.entries.get(deviceId);
    if (!entry || entry.device === null || this.work.isStopped) return false;
    const deep: DeepReconcileAsk = { reason: 'operator', actor };
    this.ask(entry, { full: true, personaIds: new Set(), reason: 'deep', urgent: true, deep }, Date.now());
    return true;
  }

  /**
   * The operator asks to sync now (step 118): a full round at once, not
   * waiting for the safety interval. `false` — the device cannot be synced
   * now; nothing is queued. The device's transient backoff (`retry`) still
   * holds: the terminal was busy or not answering a moment ago, the round
   * would fail the same way (ADR-0019, п. 22) — it starts when the pause ends.
   */
  requestFull(deviceId: string): boolean {
    const entry = this.entries.get(deviceId);
    if (!entry || entry.device === null || this.work.isStopped) return false;
    this.ask(entry, { full: true, personaIds: new Set(), reason: 'operator', urgent: true }, Date.now());
    return true;
  }

  /**
   * The deep reconcile of the device, for the status (step 118): `running`,
   * or `queued` — asked unconditionally (night, operator) and waiting for the
   * device's round slot or its pause. «If the counters differ» is not shown
   * as queued: most of the time it finds them equal and lists nothing.
   */
  deepStateOf(deviceId: string): 'queued' | 'running' | null {
    const entry = this.entries.get(deviceId);
    if (!entry) return null;
    if (entry.deepRunning) return 'running';
    const deep = entry.pending?.deep;
    return deep && deep.reason !== 'counts' ? 'queued' : null;
  }

  /** No round running and none due (tests). */
  async whenIdle(): Promise<void> {
    for (;;) {
      const waits = [...this.entries.values()].flatMap((entry) => [
        ...(entry.running ? [entry.running] : []),
        ...(entry.timer ? [entry.timer.fired] : []),
      ]);
      if (waits.length === 0) return;
      await Promise.allSettled(waits);
    }
  }

  /** Drops the rounds due later and waits for those in flight, at most `deadlineMs` (DeviceSupervisor shutdown). */
  shutdown(deadlineMs: number): Promise<boolean> {
    this.unsubscribe?.();
    this.unsubscribeCaptures?.();
    const stopped = this.work.stop({ deadlineMs });
    for (const entry of this.entries.values()) this.cancelTimer(entry);
    return stopped;
  }

  /** What one committed transaction asks of the devices (sync-scope). */
  private committed(entries: readonly AuditCommittedEntry[]): void {
    if (this.work.isStopped) return;
    const signal = syncSignalOf(entries);
    if (isEmptySignal(signal)) return;
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.device === null) continue;
      const full = signal.all || signal.deviceIds.has(id);
      if (!full && signal.personaIds.size === 0) continue;
      this.ask(entry, { full, personaIds: signal.personaIds, reason: 'signal', urgent: false }, now);
    }
  }

  /** Merges what is asked into the device's pending round and (re)arms its start. */
  private ask(entry: Entry, ask: Ask, now: number): void {
    const pending = (entry.pending ??= {
      full: false,
      personaIds: new Set(),
      hot: new Set(),
      reason: ask.reason,
      urgent: false,
      since: now,
      deep: null,
    });
    if (ask.deep) {
      pending.deep = mergeDeep(pending.deep, ask.deep);
      this.changed(entry);
    }
    if (ask.full && !pending.full) {
      pending.full = true;
      pending.reason = ask.reason;
      pending.personaIds.clear();
    }
    pending.urgent ||= ask.urgent;
    for (const id of ask.personaIds) {
      // Hot is bounded like the targeted list: past the limit the round is
      // full anyway, and the first ones asked are the ones waiting longest.
      if (pending.hot.size < this.settings.targetedLimit) pending.hot.add(id);
      if (!pending.full) pending.personaIds.add(id);
    }
    if (!pending.full && pending.personaIds.size > this.settings.targetedLimit) {
      pending.full = true;
      pending.personaIds.clear();
    }
    // During a round: it starts again after it (afterRound).
    if (!entry.running) this.schedule(entry, this.dueAt(entry, pending, now));
  }

  private dueAt(entry: Entry, pending: Pending, now: number): number {
    const due = pending.urgent ? now : Math.min(now + this.settings.debounceMs, pending.since + this.settings.maxDelayMs);
    return Math.max(due, entry.retryAt);
  }

  /** The round starts at `dueAt`; a later signal moves it, but never past the earlier of the two caps. */
  private schedule(entry: Entry, dueAt: number): void {
    this.cancelTimer(entry);
    let fire!: () => void;
    const fired = new Promise<void>((resolve) => {
      fire = resolve;
    });
    const handle = setTimeout(
      () => {
        entry.timer = null;
        this.start(entry);
        fire();
      },
      Math.max(0, dueAt - Date.now()),
    );
    entry.timer = { handle, dueAt, fired, fire };
  }

  private start(entry: Entry): void {
    const { device, pending } = entry;
    if (entry.running || device === null || pending === null) return;
    // The terminal waits for a face or a card (step 124): the round is held,
    // what is pending stays and starts when the capture ends (onModuleInit).
    if (this.captures.isCapturing(device.id)) return;
    entry.pending = null;
    const request: SyncRequest = {
      reason: pending.reason,
      scope: pending.full ? { kind: 'all' } : { kind: 'personas', personaIds: [...pending.personaIds] },
      hot: [...pending.hot],
    };
    if (pending.full) entry.lastFullAt = Date.now();

    const started = this.work.run(async () => {
      try {
        if (pending.deep) {
          entry.deepRunning = true;
          this.changed(entry);
          let deep: DeepReconcileOutcome;
          try {
            deep = await this.deep.run(device, pending.deep);
          } finally {
            entry.deepRunning = false;
            this.changed(entry);
          }
          if (deep.kind === 'retry') {
            // The same again after the pause — the deep reconcile first.
            this.follow(entry, pending, deep);
            return;
          }
          // Done or given up: the full round goes on either way.
          pending.deep = null;
        }
        const outcome = await this.runner.run(device, request);
        if (entry.failing) this.logger.log('Device sync recovered');
        entry.failing = false;
        this.follow(entry, pending, outcome);
      } catch (error) {
        // The runner owns device errors and their backoff (step 112); what
        // reaches here is the database. The request is kept for the next
        // start (a signal, the safety round) — nothing asked is dropped, and
        // an outage does not turn into a retry loop every 500 ms.
        if (!entry.failing) {
          this.logger.error('Device sync failed', error instanceof Error ? error.stack : String(error));
        }
        entry.failing = true;
        this.restore(entry, pending);
      }
    });
    if (!started) return;
    const tracked = started.finally(() => {
      if (entry.running === tracked) entry.running = null;
      this.afterRound(entry);
    });
    entry.running = tracked;
  }

  /** What came during the round starts after it, on the same debounce (its cap may already be due). */
  private afterRound(entry: Entry): void {
    if (this.work.isStopped || entry.device === null || entry.pending === null || entry.failing) return;
    this.schedule(entry, this.dueAt(entry, entry.pending, Date.now()));
  }

  /**
   * What the round asked for next (step 112). `more` — the same scope again at
   * once: the round was cut by its budget, and a revocation that came during it
   * is merged in and served first; `retry` — the same after the device's pause.
   * The hot ones stay hot: a cut or failed round may not have reached them.
   */
  private follow(entry: Entry, ran: Pending, outcome: SyncOutcome): void {
    if (outcome.kind === 'done') {
      entry.retryAt = 0;
      return;
    }
    const now = Date.now();
    entry.retryAt = outcome.kind === 'retry' ? now + outcome.afterMs : 0;
    const next: Pending = {
      full: ran.full,
      personaIds: new Set(ran.personaIds),
      hot: new Set(ran.hot),
      reason: ran.reason,
      urgent: outcome.kind === 'more',
      since: now,
      deep: ran.deep,
    };
    const later = entry.pending;
    entry.pending = next;
    if (later) {
      this.merge(next, later);
      next.since = later.since;
    }
  }

  /** A failed round's request goes back under what came during it — without starting anything. */
  private restore(entry: Entry, failed: Pending): void {
    const later = entry.pending;
    entry.pending = failed;
    failed.urgent = false;
    if (later) {
      this.merge(failed, later);
      // What came during the failed round keeps its own debounce.
      failed.since = later.since;
    }
  }

  private merge(into: Pending, from: Pending): void {
    if (from.full) {
      into.full = true;
      into.personaIds.clear();
    } else if (!into.full) {
      for (const id of from.personaIds) into.personaIds.add(id);
    }
    for (const id of from.hot) if (into.hot.size < this.settings.targetedLimit) into.hot.add(id);
    into.urgent ||= from.urgent;
    if (from.deep) into.deep = mergeDeep(into.deep, from.deep);
  }

  /**
   * Not syncable now (offline, disabled, not adopted, quarantined): what is
   * pending is dropped — the connection round covers it — and the next time
   * it can be synced counts as a connection.
   */
  private drop(entry: Entry): void {
    // A night run the device missed goes when it is back.
    if (entry.pending?.deep?.reason === 'nightly') entry.deepDueAt = 0;
    entry.device = null;
    entry.pending = null;
    entry.connectedFor = undefined;
    this.cancelTimer(entry);
  }

  /**
   * The device's sync status changed outside a round — a deep reconcile asked,
   * started or over (step 118): the page re-reads it. The executor signals
   * its rounds by itself; the publisher throttles (1 s per device).
   */
  private changed(entry: Entry): void {
    if (entry.device !== null) this.transient.publish({ type: 'device.syncProgress', deviceId: entry.device.id });
  }

  private entryOf(deviceId: string, now: number): Entry {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = {
        device: null,
        running: null,
        pending: null,
        timer: null,
        connectedFor: undefined,
        lastFullAt: 0,
        failing: false,
        deepRunning: false,
        retryAt: 0,
        deepDueAt: nextDeepAt(deviceId, now, this.settings),
      };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }

  private cancelTimer(entry: Entry): void {
    if (!entry.timer) return;
    clearTimeout(entry.timer.handle);
    entry.timer.fire();
    entry.timer = null;
  }
}

const NIGHTLY: DeepReconcileAsk = { reason: 'nightly', actor: null };
const ON_COUNTS: DeepReconcileAsk = { reason: 'counts', actor: null };

/**
 * Two asks for one run: an unconditional one wins over «if the counters
 * differ», and the operator's keeps its actor — the journal says who asked.
 */
function mergeDeep(current: DeepReconcileAsk | null, next: DeepReconcileAsk): DeepReconcileAsk {
  if (current === null) return next;
  const rank = { counts: 0, nightly: 1, operator: 2 } as const;
  return rank[next.reason] > rank[current.reason] ? next : current;
}

/**
 * The first night slot of the device after `after`: `deepHour` local time
 * plus the device's own shift. Local time — «ночью» is the site's night; the
 * day is stepped by the calendar, not by 24 h, so a DST change does not move it.
 */
export function nextDeepAt(
  deviceId: string,
  after: number,
  settings: Pick<SyncTriggerSettings, 'deepHour' | 'deepSpreadMs'>,
): number {
  const shift = settings.deepSpreadMs > 0 ? deviceShift(deviceId) % settings.deepSpreadMs : 0;
  const day = new Date(after);
  for (;;) {
    const slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), settings.deepHour).getTime() + shift;
    if (slot > after) return slot;
    day.setDate(day.getDate() + 1);
  }
}

/** A stable number of the device id (FNV-1a): the same shift after every restart. */
function deviceShift(deviceId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < deviceId.length; i += 1) {
    hash ^= deviceId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}
