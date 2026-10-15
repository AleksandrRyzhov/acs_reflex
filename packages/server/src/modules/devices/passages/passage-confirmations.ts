import { Inject, Injectable } from '@nestjs/common';
import type { Device } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { PrismaService } from '../../../database/prisma.service';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { DeviceSemaphores } from '../runtime/semaphore';
import { eventKey, matchPassages } from './match-passages';
import { PassageOutcomesRepository } from './passage-outcomes.repository';

/** DI token of the matching's margins and bounds (plan, «Эксплуатация»: constants with DI tokens). */
export const PASSAGE_CONFIRMATION_SETTINGS = Symbol('PASSAGE_CONFIRMATION_SETTINGS');

export type PassageConfirmationSettings = {
  /**
   * Added to the lock's open time: the log keeps whole seconds, so an opening
   * in the last second of the lock may be written up to a second «late».
   */
  windowMarginMs: number;
  /**
   * After the window, the log may still bring the opening: the terminal
   * writes its log a moment after the event (lateLogRetryMs of ingestion) and
   * its clock may differ from the server's by up to 3 s (step 97).
   */
  settleMs: number;
  /** The lock's open time when it was never read from the terminal, s. */
  fallbackOpenDurationS: number;
  /**
   * Passages older than this are not matched any more: a terminal back after a
   * week offline is history, and the scan stays bounded on the biggest table.
   */
  lookbackMs: number;
  /** Rows of the log read by one run at most; the rest — by the next run. */
  batchLimit: number;
};

export const DEFAULT_PASSAGE_CONFIRMATION_SETTINGS: PassageConfirmationSettings = {
  windowMarginMs: 2_000,
  settleMs: 5_000,
  fallbackOpenDurationS: 5,
  lookbackMs: 7 * 24 * 3_600_000,
  batchLimit: 2_000,
};

/**
 * Passage confirmation by the door sensor (ADR-0024): for a device in the
 * `doorSensor` mode, each passage of its log becomes `confirmed` (the door
 * was opened within the lock's open time) or `abandoned` (access was granted,
 * nobody went through) in `passage_outcomes` — the mark on its access row in the
 * journal. No journal entry of its own: a second row per passage would double
 * the feed and wear the SD card, and the access row already says it.
 *
 * Run by the ingestion (DeviceEvents) after each search of the device's log,
 * so one at a time per device; reads only the database — the terminal's log
 * is already in `events`. `completeUntil` is how far the log is known to be
 * read completely: a passage is declared abandoned only when its window and
 * the settle time are behind it, never because the log is late.
 *
 * Where the matching starts is kept in memory (`watermarks`): the earliest
 * passage still waiting. After a restart — the moment the mode was switched
 * on, bounded by the lookback.
 */
@Injectable()
export class PassageConfirmations {
  private readonly watermarks = new Map<string, Date>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PassageOutcomesRepository,
    private readonly semaphores: DeviceSemaphores,
    private readonly transientEvents: TransientEventsPublisher,
    private readonly domainEvents: DomainEventsService,
    @Inject(PASSAGE_CONFIRMATION_SETTINGS) private readonly settings: PassageConfirmationSettings,
  ) {}

  /**
   * Decides what the log allows now. Returns when to run again — the earliest
   * waiting passage's due time — or `null` when nothing waits.
   */
  async evaluate(
    device: Pick<Device, 'id' | 'passageConfirmation' | 'passageConfirmationSince' | 'passageKind'>,
    completeUntil: Date | null,
    now: Date = new Date(),
  ): Promise<Date | null> {
    if (device.passageConfirmation !== 'doorSensor' || device.passageConfirmationSince === null) {
      this.watermarks.delete(device.id);
      return null;
    }
    const from = new Date(
      Math.max(
        device.passageConfirmationSince.getTime(),
        now.getTime() - this.settings.lookbackMs,
        this.watermarks.get(device.id)?.getTime() ?? 0,
      ),
    );

    const db = <T>(work: () => Promise<T>) => this.semaphores.database.use(work);
    const [rows, decided, openDuration] = await db(() =>
      Promise.all([
        this.repository.findLogEvents(this.prisma, device.id, from, this.settings.batchLimit),
        this.repository.findDecided(this.prisma, device.id, from),
        this.repository.findOpenDuration(this.prisma, device.id),
      ]),
    );

    // A full batch is cut somewhere: a passage near its end may have its
    // opening in the next batch — only what lies before the last row is judged.
    const last = rows.at(-1);
    const readUntil =
      rows.length >= this.settings.batchLimit && last !== undefined
        ? new Date(Math.min(completeUntil?.getTime() ?? 0, last.occurredAt.getTime() - 1))
        : completeUntil;

    const result = matchPassages({
      events: rows,
      decided: new Set(decided.map(eventKey)),
      usedDoors: new Set(decided.flatMap((outcome) => (outcome.door ? [eventKey(outcome.door)] : []))),
      windowMs: (openDuration ?? this.settings.fallbackOpenDurationS) * 1_000 + this.settings.windowMarginMs,
      settleMs: this.settings.settleMs,
      completeUntil: readUntil,
      order: device.passageKind === 'turnstile' ? 'earliest' : 'latest',
    });

    if (result.confirmed.length > 0 || result.abandoned.length > 0) {
      // One statement, so no transaction; the journal itself is not touched (ban №4).
      const outcomes = [...result.confirmed, ...result.abandoned.map((passage) => ({ passage, door: null }))];
      await db(() => this.repository.insert(this.prisma, device.id, outcomes));
      // After the commit: shown access rows get their outcome without rereading the feed's pages.
      this.transientEvents.publish({ type: 'journal.passageDecided' });
      // Step 164: a passage at a door-sensor device is notified only once it is «confirmed».
      this.domainEvents.emit('passage.decided', {
        outcomes: outcomes.map(({ passage, door }) => ({
          deviceId: device.id,
          occurredAt: passage.occurredAt,
          serialNo: passage.serialNo,
          outcome: door === null ? 'abandoned' : 'confirmed',
        })),
      });
    }

    // The next run starts at the earliest passage still waiting; none waits — at the last row read.
    const settled = new Set([
      ...decided.map(eventKey),
      ...result.confirmed.map(({ passage }) => eventKey(passage)),
      ...result.abandoned.map(eventKey),
    ]);
    const waiting = rows.find((row) => row.kind === 'passage' && !settled.has(eventKey(row)));
    const watermark = waiting?.occurredAt ?? last?.occurredAt;
    if (watermark) this.watermarks.set(device.id, watermark);

    // A full batch: the rest of the log at once, not when a passage falls due.
    return rows.length >= this.settings.batchLimit && result.nextDueAt === null ? now : result.nextDueAt;
  }
}
