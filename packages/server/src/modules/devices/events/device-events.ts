import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { describeAccessEvent, formatErrorMessage, type DeviceDirection, type ErrorCode } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import { AuditWriter, type AuditWriteInput } from '../../audit/audit.writer';
import { EventsPartitionService } from '../../events/events-partition.service';
import { PersonasRepository } from '../../personas/personas.repository';
import { addressOf, connectionGap, DeviceClients } from '../connection/device-clients';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException } from '../connection/device-errors';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import type { IsapiClient } from '../isapi/isapi-client';
import { IsapiError, stripQuery } from '../isapi/isapi-errors';
import { ClockTrust } from '../runtime/clock-trust';
import { DeviceClocks } from '../runtime/device-clocks';
import type { DeviceLane } from '../runtime/device-lane';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSemaphores } from '../runtime/semaphore';
import {
  ACS_EVENT_PATH,
  existsFromCond,
  newestCond,
  parseAcsEventPage,
  rawSerialNo,
  searchBody,
  serialRangeCond,
  sinceCond,
  type AcsEventCond,
  type AcsEventPage,
} from './acs-event-search';
import { ContiguousWindow } from './contiguous-window';
import { DeviceEventsRepository, type CursorPosition } from './device-events.repository';
import { normalizeAcsEvent, type AcsEventContext, type NormalizedAcsEvent } from './normalize-acs-event';

/** DI token of the ingestion's intervals and limits (plan, «Эксплуатация»: constants with DI tokens). */
export const DEVICE_EVENT_SETTINGS = Symbol('DEVICE_EVENT_SETTINGS');

export type DeviceEventSettings = {
  /**
   * An online device's log is searched this often. Until the event stream
   * (step 101) signals new events, polling is the only way to see them;
   * 10 s is the plan's "только опрос" rate, and our requests do not add
   * events to the terminal's log (recon В3). Step 101 turns this into the
   * safety poll.
   */
  pollIntervalMs: number;
  /**
   * Events waiting above a hole in one search, at most. A hole followed by
   * this many events is not an out-of-order second: the search stops and the
   * hole is judged as at the end of a search (ADR-0016) — memory on a Pi
   * stays bounded when a long-offline terminal's ring overwrote the cursor.
   */
  holeBufferLimit: number;
};

export const DEFAULT_DEVICE_EVENT_SETTINGS: DeviceEventSettings = {
  pollIntervalMs: 10_000,
  holeBufferLimit: 3_000,
};

/**
 * `maxResults` when the capabilities did not say. 30 is what the terminal
 * gives at most whatever is asked (recon В4); asking more is harmless —
 * paging goes by what came back.
 */
const FALLBACK_PAGE_SIZE = 30;

/** 0x1/0x40b, 0x1/0x442 — the terminal had no memory for offline events: some are lost ON the device. */
const STORAGE_ALARM_MAJOR = 0x1;
const STORAGE_ALARM_MINORS: ReadonlySet<number> = new Set([0x40b, 0x442]);

/** `employeeNo` as we write it: `String(terminal_no)` — no sign, no leading zeros, an int4. */
const TERMINAL_NO = /^[1-9]\d{0,9}$/;
const TERMINAL_NO_MAX = 2_147_483_647;

type StatusError = { code: ErrorCode; params: Record<string, string> };

/**
 * A hole seen at the end of a search: the cursor stopped at `cursor`, events
 * up to `maxSeen` were above it. Seen again at the same place by the next
 * search, the missing numbers below `maxSeen` are declared lost.
 */
type HoleObservation = { epoch: number; cursor: bigint; maxSeen: bigint };

/** An event taken by the window; `event: null` — a number without a usable code: passed, not stored. */
type Received = { event: NormalizedAcsEvent | null };

type Entry = {
  running: Promise<void> | null;
  nextAt: number;
  /** `onlineSince` of the connection the reset probe was made for (`undefined` — none yet). */
  probedFor: number | null | undefined;
  hole: HoleObservation | null;
  /** A failure streak is logged once. */
  failing: boolean;
  lastFetchAt: number | null;
  error: StatusError | null;
  /** Time of the latest «no memory for offline events» the terminal reported. */
  storageAlarmAt: Date | null;
};

/** What ingestion knows about a device, in memory — for health (step 125). */
export type DeviceEventIngestStatus = {
  lastFetchAt: string | null;
  error: { code: ErrorCode; message: string } | null;
  storageAlarmAt: string | null;
};

type Search = { device: RuntimeDevice; client: IsapiClient; lane: DeviceLane; pageSize: number };

/** Mutable position of one run: the cursor as committed, and the latest event time. */
type Position = CursorPosition & { lastEventAt: Date | null };

/** The cursor moved under us (a replacement began a new epoch): the page is rolled back, the next poll re-reads. */
class CursorMovedError extends Error {
  constructor() {
    super('Event cursor moved during ingestion');
  }
}

/**
 * Event ingestion by cursor (step 100; stage2 plan, «События устройств»;
 * ADR-0016). The ONLY writer of `access_events`: the terminal's log is
 * searched with `beginSerialNo = cursor + 1`, a page is one lane task and one
 * transaction (rows + cursor), so a stop at any point loses nothing and a
 * page read twice adds nothing.
 *
 * - The cursor is the contiguous prefix of the numbers received
 *   (ContiguousWindow): the log comes sorted by time, not by number.
 * - A hole that is still there at the end of a second search is a loss on
 *   the terminal (ring overwritten): `device.eventsGap`, the cursor goes
 *   through it.
 * - On each connection: the log still reaches the cursor, or it was reset —
 *   a new epoch from 0, `device.eventLogReset`.
 * - Adoption: the first cursor is the terminal's latest event, history is not
 *   loaded. Replacement: a new epoch resuming by time from its detection
 *   (DeviceConnections writes it with the quarantine).
 * - «No memory for offline events» codes are kept in memory for health.
 *
 * Only adopted devices are read: a terminal not adopted may carry people of
 * another numbering, and their passages would be put on our employees.
 *
 * Every exchange goes through the device's lane at the `events` priority and
 * outside a transaction (CLAUDE.md, «Устройства», п. 2, 4); database work is
 * under the devices' semaphore.
 */
@Injectable()
export class DeviceEvents {
  private readonly logger = new Logger(DeviceEvents.name);
  private readonly entries = new Map<string, Entry>();
  private readonly work = new BackgroundWork();

  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: DevicesRepository,
    private readonly repository: DeviceEventsRepository,
    private readonly personas: PersonasRepository,
    private readonly partitions: EventsPartitionService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly lanes: DeviceLanes,
    private readonly clients: DeviceClients,
    private readonly connections: DeviceConnections,
    private readonly clocks: DeviceClocks,
    private readonly trust: ClockTrust,
    private readonly semaphores: DeviceSemaphores,
    @Inject(DEVICE_EVENT_SETTINGS) private readonly settings: DeviceEventSettings,
  ) {}

  /**
   * One supervisor tick: starts the fetch of every online adopted device that
   * is due — a new connection (the reset probe) or the poll interval — and
   * returns at once. Tests wait with `whenIdle()`.
   */
  maintain(devices: readonly RuntimeDevice[], now: number = Date.now()): void {
    const ids = new Set(devices.map((device) => device.id));
    for (const id of this.entries.keys()) if (!ids.has(id)) this.entries.delete(id);

    for (const device of devices) {
      if (!fetchable(device)) continue;
      const onlineSince = this.connections.onlineSince(device.id);
      if (onlineSince === null) continue;
      const entry = this.entryOf(device.id);
      if (entry.running) continue;
      if (entry.probedFor === onlineSince && now < entry.nextAt) continue;
      this.start(entry, () => this.fetch(device, entry));
    }
  }

  /**
   * Reads the device's log up to its end now (tests; later steps' "read now").
   * Waits for a fetch already running, then runs its own. Errors other than
   * the device's are thrown.
   */
  async fetchOnce(deviceId: string): Promise<void> {
    const device = await this.semaphores.database.use(() => this.devices.findRuntimeDevice(this.prisma, deviceId));
    if (!device || !fetchable(device)) return;
    const entry = this.entryOf(deviceId);
    while (entry.running) await entry.running.catch(() => undefined);
    const started = this.work.run(() => this.fetch(device, entry));
    if (!started) return;
    await this.track(entry, started);
  }

  async whenIdle(): Promise<void> {
    for (;;) {
      const running = [...this.entries.values()].flatMap((entry) => (entry.running ? [entry.running] : []));
      if (running.length === 0) return;
      await Promise.allSettled(running);
    }
  }

  /** Waits for the fetches in flight, at most `deadlineMs` (DeviceSupervisor shutdown). */
  shutdown(deadlineMs: number): Promise<boolean> {
    return this.work.stop({ deadlineMs });
  }

  statusOf(deviceId: string): DeviceEventIngestStatus | null {
    const entry = this.entries.get(deviceId);
    if (!entry) return null;
    return {
      lastFetchAt: entry.lastFetchAt === null ? null : new Date(entry.lastFetchAt).toISOString(),
      error: entry.error === null ? null : { code: entry.error.code, message: formatErrorMessage(entry.error.code, entry.error.params) },
      storageAlarmAt: entry.storageAlarmAt?.toISOString() ?? null,
    };
  }

  private start(entry: Entry, job: () => Promise<void>): void {
    const started = this.work.run(async () => {
      try {
        await job();
        if (entry.failing) this.logger.log('Device event ingestion recovered');
        entry.failing = false;
      } catch (error) {
        // Not the device (handled in fetch): the database. Retried on the
        // next poll; one line per failure streak, not per poll.
        if (!entry.failing) {
          this.logger.error('Device event ingestion failed', error instanceof Error ? error.stack : String(error));
        }
        entry.failing = true;
      }
    });
    if (started) void this.track(entry, started);
  }

  private async track(entry: Entry, started: Promise<void>): Promise<void> {
    const tracked = started.finally(() => {
      if (entry.running === tracked) entry.running = null;
    });
    entry.running = tracked;
    await tracked;
  }

  private async fetch(device: RuntimeDevice, entry: Entry): Promise<void> {
    entry.nextAt = Date.now() + this.settings.pollIntervalMs;
    let client: IsapiClient;
    try {
      client = this.clients.clientOf(device);
    } catch {
      // Password under another PIN_MASTER_KEY: DeviceConnections reports it.
      return;
    }
    const search: Search = {
      device,
      client,
      lane: this.lanes.laneOf(device.id),
      pageSize: device.capabilities?.eventPageSize ?? FALLBACK_PAGE_SIZE,
    };
    try {
      await this.ingest(search, entry);
      entry.lastFetchAt = Date.now();
      entry.error = null;
    } catch (error) {
      if (error instanceof CursorMovedError) return;
      if (!(error instanceof IsapiError)) throw error;
      // Shutdown cut the request: nothing is known.
      if (error.kind === 'aborted' && this.work.isStopped) return;
      if (error.kind === 'authFailed') {
        // One refusal stops every client of the device; whoever got it records it (ADR-0012).
        await this.connections.recordAuthFailure(device);
        return;
      }
      // Anything else: the connection state machine judges the line; the
      // fetch is repeated on the next poll from the committed cursor.
      const reason = toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
      entry.error = { code: reason.code, params: stringParams(reason.params) };
    }
  }

  private async ingest(search: Search, entry: Entry): Promise<void> {
    const { device } = search;
    const row = await this.db(() => this.repository.findCursor(this.prisma, device.id));
    const onlineSince = this.connections.onlineSince(device.id);

    if (row === null) {
      // Adoption: from the terminal's latest event on, no history (its
      // numbers belong to whoever ran the terminal before).
      const head = await this.newestSerialNo(search);
      await this.db(() => this.repository.createCursor(this.prisma, device.id, head));
      entry.probedFor = onlineSince;
      return;
    }

    const position: Position = { epoch: row.epoch, lastSerialNo: row.lastSerialNo, lastEventAt: row.lastEventAt };

    if (row.resumeFrom !== null) {
      // A replaced terminal: its first event since the replacement was detected.
      const first = await this.firstSerialNoSince(search, row.resumeFrom);
      // Nothing yet: asked again next poll — setting the cursor to the head
      // now could skip an event written between the two questions.
      if (first === null) return;
      const moved = await this.db(() =>
        this.repository.moveCursor(this.prisma, device.id, position, { lastSerialNo: first - 1n }),
      );
      if (!moved) throw new CursorMovedError();
      position.lastSerialNo = first - 1n;
      entry.hole = null;
    }

    if (entry.probedFor !== onlineSince) {
      // Once per connection (stage2 plan, «При каждом подключении»). Not the
      // newest event by time — after a clock jump the newest by time is not
      // the greatest number — but "is anything numbered at or above the
      // cursor still there": a reset log restarts below it.
      if (position.lastSerialNo > 0n && !(await this.existsFrom(search, position.lastSerialNo))) {
        await this.resetEpoch(device, position);
        entry.hole = null;
      }
      entry.probedFor = onlineSince;
    }

    await this.readLog(search, entry, position);
  }

  /** The search from the cursor to the end of the log, page by page. */
  private async readLog(search: Search, entry: Entry, position: Position): Promise<void> {
    const window = new ContiguousWindow<Received>(position.lastSerialNo);
    const cond = serialRangeCond(position.lastSerialNo + 1n, search.pageSize);
    const searchId = randomUUID();
    let offset = 0;
    // Asked once per search: a partition added by the catch-up is newer, not older.
    const oldestPartitionStart = (await this.partitions.oldestPartitionStart('access_events')) ?? new Date(0);

    for (;;) {
      const page = await this.searchPage(search, searchId, offset, cond);
      const context: AcsEventContext = {
        receivedAt: new Date(),
        deviceOffsetMinutes: this.clocks.utcOffsetOf(search.device.id),
        oldestPartitionStart,
        serverClockTrusted: this.trust.state().trusted,
        direction: search.device.direction as DeviceDirection | null,
      };
      for (const item of page.items) {
        const result = normalizeAcsEvent(item, context);
        if (result.ok) window.add(result.event.serialNo, { event: result.event });
        else if (result.reason === 'code') window.add(result.serialNo, { event: null });
        // Without a readable number the event cannot be placed: its number,
        // if the terminal had one, shows up as a hole.
      }
      const drained = window.drain();
      if (drained.length > 0) await this.commit(search.device, entry, position, window.cursor, drained, null);
      if (!page.more || window.pendingCount > this.settings.holeBufferLimit) break;
      offset += page.items.length;
    }

    await this.settleHoles(search.device, entry, position, window);
  }

  /**
   * Numbers still missing below what was received. The same hole at the same
   * cursor in two searches in a row is a loss on the terminal — not an event
   * written a moment late — and the cursor goes through it (ADR-0011, п. 7).
   * Only numbers up to what the FIRST sighting saw are declared: holes that
   * appeared since get their own second look.
   */
  private async settleHoles(
    device: RuntimeDevice,
    entry: Entry,
    position: Position,
    window: ContiguousWindow<Received>,
  ): Promise<void> {
    const seen = entry.hole;
    if (seen !== null && seen.epoch === position.epoch && seen.cursor === window.cursor) {
      while (window.minPending !== null && window.minPending <= seen.maxSeen) {
        const gap = window.skipHole()!;
        // Drain before reading the cursor: it is the drain that moves it.
        const drained = window.drain();
        await this.commit(device, entry, position, window.cursor, drained, gap);
      }
    }
    entry.hole =
      window.maxPending === null ? null : { epoch: position.epoch, cursor: window.cursor, maxSeen: window.maxPending };
  }

  /**
   * One page: its stored rows and the cursor in one transaction; with the
   * journal entry of a gap when the cursor goes through one. Partitions for
   * the rows' months are made before (ADR-0015, п. 4: DDL locks the parent).
   */
  private async commit(
    device: RuntimeDevice,
    entry: Entry,
    position: Position,
    cursor: bigint,
    received: readonly Received[],
    gap: { from: bigint; to: bigint } | null,
  ): Promise<void> {
    const events = received.flatMap((item) => (item.event ? [item.event] : []));
    // Noise (our stream's arm/disarm, «lock opened» next to the passage) moves
    // the cursor but is not kept — the catalog decides (step 99).
    const stored = events.filter((event) => describeAccessEvent(event.major, event.minor).storedByDefault);
    await this.partitions.ensurePartitionsFor('access_events', stored.map((event) => event.occurredAt));

    let lastEventAt = position.lastEventAt;
    for (const event of events) if (lastEventAt === null || event.occurredAt > lastEventAt) lastEventAt = event.occurredAt;

    const audit: AuditWriteInput | null =
      gap === null
        ? null
        : {
            type: 'device.eventsGap',
            actor: null,
            target: { device },
            params: { name: device.name, from: gap.from.toString(), to: gap.to.toString() },
          };
    await this.db(() =>
      this.transaction(audit, async (tx) => {
        const rows = await this.toRows(tx, device, stored);
        await this.repository.insertEvents(tx, rows);
        const next = { lastSerialNo: cursor, ...(lastEventAt && { lastEventAt }) };
        if (!(await this.repository.moveCursor(tx, device.id, position, next))) throw new CursorMovedError();
      }),
    );
    position.lastSerialNo = cursor;
    position.lastEventAt = lastEventAt;
    this.noteStorageAlarms(device, entry, events);
  }

  private async resetEpoch(device: RuntimeDevice, position: Position): Promise<void> {
    await this.db(() =>
      this.transaction(
        { type: 'device.eventLogReset', actor: null, target: { device }, params: { name: device.name } },
        async (tx) => {
          if (!(await this.repository.beginResetEpoch(tx, device.id, position))) throw new CursorMovedError();
        },
      ),
    );
    position.epoch += 1;
    position.lastSerialNo = 0n;
  }

  /**
   * A transaction with its journal entry goes through withDomainEvents (the
   * one "after commit" point, ADR-0006); a plain page has no journal entry
   * and nothing to wake.
   */
  private async transaction(audit: AuditWriteInput | null, work: (tx: TransactionClient) => Promise<void>): Promise<void> {
    if (audit === null) {
      await this.prisma.$transaction((tx) => work(tx));
      return;
    }
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await work(tx);
      await this.audit.write(tx, audit);
      return { result: undefined };
    });
  }

  /**
   * `employeeNo` → the persona (deleted ones included: a passage of someone
   * not yet erased from the terminal is theirs) and the department they are
   * in now — the department at the time of the passage (ADR-0015, п. 8). The
   * name from the device is kept only for someone we do not know.
   */
  private async toRows(
    tx: TransactionClient,
    device: RuntimeDevice,
    events: readonly NormalizedAcsEvent[],
  ): Promise<Prisma.AccessEventCreateManyInput[]> {
    const terminalNos = events.flatMap((event) => {
      const no = terminalNoOf(event.employeeNo);
      return no === null ? [] : [no];
    });
    const personas = await this.personas.findIdsByTerminalNosIncludingDeleted(tx, terminalNos);
    return events.map((event) => {
      const no = terminalNoOf(event.employeeNo);
      const persona = no === null ? undefined : personas.get(no);
      return {
        deviceId: device.id,
        serialNo: event.serialNo,
        occurredAt: event.occurredAt,
        deviceNameSnapshot: device.name,
        major: event.major,
        minor: event.minor,
        personaId: persona?.id ?? null,
        departmentId: persona?.departmentId ?? null,
        employeeNo: event.employeeNo,
        deviceUserName: persona ? null : event.deviceUserName,
        cardNo: event.cardNo,
        verifyMode: event.verifyMode,
        attendanceStatus: event.attendanceStatus,
        doorNo: event.doorNo,
        readerNo: event.readerNo,
        direction: event.direction,
        receivedAt: event.receivedAt,
        deviceReportedAt: event.deviceReportedAt,
      };
    });
  }

  /** Kept for health (step 125); a new alarm is logged once — a state change, not a line per poll. */
  private noteStorageAlarms(device: RuntimeDevice, entry: Entry, events: readonly NormalizedAcsEvent[]): void {
    for (const event of events) {
      if (event.major !== STORAGE_ALARM_MAJOR || !STORAGE_ALARM_MINORS.has(event.minor)) continue;
      if (entry.storageAlarmAt !== null && event.occurredAt <= entry.storageAlarmAt) continue;
      entry.storageAlarmAt = event.occurredAt;
      this.logger.warn(`Device ${device.id}: the terminal reports no memory for offline events (serial ${event.serialNo})`);
    }
  }

  /** The greatest number among the newest events by time; 0 — the log is empty. */
  private async newestSerialNo(search: Search): Promise<bigint> {
    const page = await this.searchPage(search, randomUUID(), 0, newestCond(search.pageSize));
    let head = 0n;
    for (const item of page.items) {
      const serialNo = rawSerialNo(item);
      if (serialNo !== null && serialNo > head) head = serialNo;
    }
    return head;
  }

  /** The lowest number among the first events at or after `since`; `null` — none yet. */
  private async firstSerialNoSince(search: Search, since: Date): Promise<bigint | null> {
    const page = await this.searchPage(search, randomUUID(), 0, sinceCond(since, search.pageSize));
    let first: bigint | null = null;
    for (const item of page.items) {
      const serialNo = rawSerialNo(item);
      if (serialNo !== null && (first === null || serialNo < first)) first = serialNo;
    }
    return first;
  }

  private async existsFrom(search: Search, serialNo: bigint): Promise<boolean> {
    const page = await this.searchPage(search, randomUUID(), 0, existsFromCond(serialNo));
    return page.items.length > 0 || page.totalMatches > 0;
  }

  private async searchPage(search: Search, searchId: string, offset: number, cond: AcsEventCond): Promise<AcsEventPage> {
    const response = await search.lane.run('events', ({ signal }) =>
      search.client.request({
        method: 'POST',
        path: ACS_EVENT_PATH,
        body: searchBody(searchId, offset, cond),
        contentType: 'application/json',
        signal,
      }),
    );
    const page = parseAcsEventPage(response.json());
    if (page === null) {
      throw new IsapiError({ kind: 'badResponse', errorClass: 'device', method: 'POST', path: stripQuery(ACS_EVENT_PATH) });
    }
    return page;
  }

  private db<T>(work: () => Promise<T>): Promise<T> {
    return this.semaphores.database.use(work);
  }

  private entryOf(deviceId: string): Entry {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = {
        running: null,
        nextAt: 0,
        probedFor: undefined,
        hole: null,
        failing: false,
        lastFetchAt: null,
        error: null,
        storageAlarmAt: null,
      };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }
}

/**
 * Read only from an adopted terminal the runtime talks to: enabled,
 * configured, password not refused, not in quarantine.
 */
function fetchable(device: RuntimeDevice): boolean {
  return (
    device.adoptionState === 'adopted' && device.enabled && connectionGap(device) === null && device.authFailedAt === null
  );
}

function terminalNoOf(employeeNo: string | null): number | null {
  if (employeeNo === null || !TERMINAL_NO.test(employeeNo)) return null;
  const number = Number(employeeNo);
  return number <= TERMINAL_NO_MAX ? number : null;
}

function stringParams(params: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params ?? {})) out[key] = String(value);
  return out;
}
