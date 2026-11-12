import { Injectable } from '@nestjs/common';
import {
  DOOR_OPENED_KIND,
  DOOR_UNLOCK_CAUSE_KINDS,
  PASSAGE_EVENT_KINDS,
  type EventKind,
  type PassageOutcome,
} from '@reflex/shared';
import type { PrismaLike } from '../../../database/transaction.types';
import { SETTINGS_DOOR_NO } from '../settings/device-settings.repository';
import type { MatchEvent, MatchEventKind } from './match-passages';

export type DecidedOutcome = {
  readonly occurredAt: Date;
  readonly serialNo: bigint;
  readonly door: { readonly occurredAt: Date; readonly serialNo: bigint } | null;
};

/** The journal key of an access row — its terminal row in `events`. */
export type PassageKey = { readonly deviceId: string; readonly occurredAt: Date; readonly serialNo: bigint };

// Виды событий, которые читает сопоставление (ADR-0024, ADR-0049): проходы, причины открыть дверь, «дверь открыта».
const MATCH_KINDS = new Map<string, MatchEventKind>([
  ...PASSAGE_EVENT_KINDS.map((kind) => [kind, 'passage'] as const),
  ...DOOR_UNLOCK_CAUSE_KINDS.map((kind) => [kind, 'cause'] as const),
  [DOOR_OPENED_KIND, 'doorOpened'],
]);
const READ_KINDS: EventKind[] = [...PASSAGE_EVENT_KINDS, ...DOOR_UNLOCK_CAUSE_KINDS, DOOR_OPENED_KIND];

/**
 * `passage_outcomes` and what the matching reads of the journal (ADR-0024).
 * Writes only INSERT, like the journal itself: an outcome once decided stays.
 *
 * The primary key leads with `occurred_at`: every read is a recent range of
 * time — the matching's window, the live feed's last minutes — or an exact key.
 */
@Injectable()
export class PassageOutcomesRepository {
  /**
   * Accesses, causes of opening the door and openings of the device's
   * terminal log, oldest first, by the unique `(device_id, occurred_at,
   * serial_no)` — the partition key bounds the scan.
   */
  async findLogEvents(db: PrismaLike, deviceId: string, from: Date, limit: number): Promise<MatchEvent[]> {
    const rows = await db.event.findMany({
      where: {
        deviceId,
        occurredAt: { gte: from },
        type: null,
        kind: { in: READ_KINDS },
      },
      select: { occurredAt: true, serialNo: true, kind: true },
      orderBy: [{ occurredAt: 'asc' }, { serialNo: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      // The filter selects these kinds only.
      kind: MATCH_KINDS.get(row.kind!)!,
      occurredAt: row.occurredAt,
      // A terminal row always has its number (CHECK events_kind).
      serialNo: row.serialNo!,
    }));
  }

  async findDecided(db: PrismaLike, deviceId: string, from: Date): Promise<DecidedOutcome[]> {
    const rows = await db.passageOutcome.findMany({
      where: { occurredAt: { gte: from }, deviceId },
      select: { occurredAt: true, serialNo: true, doorOccurredAt: true, doorSerialNo: true },
    });
    return rows.map((row) => ({
      occurredAt: row.occurredAt,
      serialNo: row.serialNo,
      door:
        row.doorOccurredAt === null || row.doorSerialNo === null
          ? null
          : { occurredAt: row.doorOccurredAt, serialNo: row.doorSerialNo },
    }));
  }

  /** The lock's open time of the device's door, s; `null` — not known (never read from the terminal). */
  async findOpenDuration(db: PrismaLike, deviceId: string): Promise<number | null> {
    const door = await db.deviceDoorSettings.findUnique({
      where: { deviceId_doorNo: { deviceId, doorNo: SETTINGS_DOOR_NO } },
      select: { openDuration: true },
    });
    return door?.openDuration ?? null;
  }

  /** A repeated decision (a second run over the same log) adds nothing: the key is the access. */
  async insert(
    db: PrismaLike,
    deviceId: string,
    outcomes: readonly { passage: MatchEvent; door: MatchEvent | null }[],
  ): Promise<void> {
    if (outcomes.length === 0) return;
    await db.passageOutcome.createMany({
      data: outcomes.map(({ passage, door }) => ({
        deviceId,
        occurredAt: passage.occurredAt,
        serialNo: passage.serialNo,
        outcome: door === null ? 'abandoned' : 'confirmed',
        doorOccurredAt: door?.occurredAt ?? null,
        doorSerialNo: door?.serialNo ?? null,
      })),
      skipDuplicates: true,
    });
  }

  /** Outcomes of these accesses — the journal's rows (one query per page). */
  async findByPassages(db: PrismaLike, keys: readonly PassageKey[]): Promise<Map<string, PassageOutcome>> {
    if (keys.length === 0) return new Map();
    const rows = await db.passageOutcome.findMany({
      where: { OR: keys.map(({ deviceId, occurredAt, serialNo }) => ({ occurredAt, deviceId, serialNo })) },
      select: { deviceId: true, occurredAt: true, serialNo: true, outcome: true },
    });
    return new Map(rows.map((row) => [passageKeyString(row), row.outcome as PassageOutcome]));
  }

  /** Outcomes of accesses since `from`, at most `limit` newest — the live feed's overlay. */
  async findSince(
    db: PrismaLike,
    from: Date,
    limit: number,
  ): Promise<(PassageKey & { outcome: PassageOutcome })[]> {
    const rows = await db.passageOutcome.findMany({
      where: { occurredAt: { gte: from } },
      select: { deviceId: true, occurredAt: true, serialNo: true, outcome: true },
      orderBy: { occurredAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({ ...row, outcome: row.outcome as PassageOutcome }));
  }
}

export function passageKeyString(key: PassageKey): string {
  return `${key.deviceId}:${key.occurredAt.getTime()}:${key.serialNo}`;
}
