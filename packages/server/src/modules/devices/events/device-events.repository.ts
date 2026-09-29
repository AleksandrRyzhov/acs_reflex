import { Injectable } from '@nestjs/common';
import type { DeviceEventCursor, Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/** The cursor as ingestion expects to find it — every move is conditional on it. */
export type CursorPosition = { epoch: number; lastSerialNo: bigint };

/**
 * `device_event_cursors` and `access_events` (step 100; ADR-0015, ADR-0016).
 *
 * `access_events` is written by INSERT only (CLAUDE.md, «Устройства», п. 6):
 * there is no method here that could change or delete a row.
 *
 * Cursor moves are conditional updates on the position the caller read
 * (`false` — someone moved it meanwhile: a replacement began a new epoch).
 * Ingestion of a device runs one at a time in this process, so a miss is
 * rare, and the page transaction is rolled back with its rows.
 *
 * Methods take `PrismaLike` first: the transaction belongs to the caller
 * (_PATTERNS.md, «Транзакции и аудит»).
 */
@Injectable()
export class DeviceEventsRepository {
  async findCursor(db: PrismaLike, deviceId: string): Promise<DeviceEventCursor | null> {
    return db.deviceEventCursor.findUnique({ where: { deviceId } });
  }

  /**
   * The first cursor of an adopted device: after the terminal's latest event,
   * history is not loaded (stage2 plan, «Принятие устройства»). `false` — a
   * cursor already exists.
   */
  async createCursor(db: PrismaLike, deviceId: string, lastSerialNo: bigint): Promise<boolean> {
    const { count } = await db.deviceEventCursor.createMany({ data: [{ deviceId, lastSerialNo }], skipDuplicates: true });
    return count === 1;
  }

  async moveCursor(
    db: PrismaLike,
    deviceId: string,
    expected: CursorPosition,
    next: { lastSerialNo: bigint; lastEventAt?: Date },
  ): Promise<boolean> {
    const { count } = await db.deviceEventCursor.updateMany({
      where: { deviceId, epoch: expected.epoch, lastSerialNo: expected.lastSerialNo },
      data: { lastSerialNo: next.lastSerialNo, ...(next.lastEventAt && { lastEventAt: next.lastEventAt }), resumeFrom: null },
    });
    return count === 1;
  }

  /** The terminal's log was reset: numbering starts over in a new epoch. */
  async beginResetEpoch(db: PrismaLike, deviceId: string, expected: CursorPosition): Promise<boolean> {
    const { count } = await db.deviceEventCursor.updateMany({
      where: { deviceId, epoch: expected.epoch, lastSerialNo: expected.lastSerialNo },
      data: { epoch: { increment: 1 }, lastSerialNo: 0n, resumeFrom: null },
    });
    return count === 1;
  }

  /**
   * Another terminal answers for the device (quarantine, step 94): its
   * numbering says nothing about the old one's. A new epoch that resumes by
   * TIME from `detectedAt` — passages on the new terminal before the
   * operator confirms it are not lost (stage2 plan, «Подтверждённая замена»).
   * Written in the quarantine's own transaction. A device never read yet gets
   * its first cursor this way.
   */
  async beginReplacementEpoch(db: PrismaLike, deviceId: string, detectedAt: Date): Promise<void> {
    await db.deviceEventCursor.upsert({
      where: { deviceId },
      create: { deviceId, resumeFrom: detectedAt },
      update: { epoch: { increment: 1 }, lastSerialNo: 0n, resumeFrom: detectedAt },
    });
  }

  /** Rows already there (the same page read twice) are skipped by the primary key. */
  async insertEvents(db: PrismaLike, rows: readonly Prisma.AccessEventCreateManyInput[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { count } = await db.accessEvent.createMany({ data: [...rows], skipDuplicates: true });
    return count;
  }
}
