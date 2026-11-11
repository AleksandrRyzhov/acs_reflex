import { Injectable } from '@nestjs/common';
import type { Event, Prisma } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';
import { accessCodeCondition } from '../journal/journal.repository';

/** Terminal codes of passages and refusals — what photo control shows; built once from the catalog. */
const PASSAGE_CODES: Prisma.EventWhereInput = (() => {
  const codes = accessCodeCondition((definition) => definition.category === 'passage' || definition.category === 'denied');
  if (codes === null || codes === 'all') throw new Error('The access catalog has no passages to show');
  return codes;
})();

/** A terminal row: `type IS NULL` (ADR-0023, п. 1). */
export type PassageRow = Event & { deviceId: string; serialNo: bigint; major: number; minor: number; receivedAt: Date };

/** Reading `events` for photo control — INSERT only elsewhere, nothing here writes (ban №4). */
@Injectable()
export class PhotoControlRepository {
  /**
   * The newest passage or refusal of one device, however old: a window may
   * hold it until the next passage. Ordered by `(occurred_at, serial_no)` —
   * the unique key `(device_id, occurred_at, serial_no)` read backwards: no
   * sort, and the scan stops at the device's newest passage.
   */
  async findLatestPassage(db: PrismaLike, deviceId: string): Promise<PassageRow | null> {
    const row = await db.event.findFirst({
      where: { deviceId, type: null, ...PASSAGE_CODES },
      orderBy: [{ occurredAt: 'desc' }, { serialNo: 'desc' }],
    });
    return row as PassageRow | null;
  }
}
