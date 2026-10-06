import type { Event, Prisma } from '../../generated/prisma/client';
import type { PrismaLike } from '../database/transaction.types';

/**
 * A terminal event of the journal: `type IS NULL` and the fields CHECK
 * events_kind requires of such a row (ADR-0023, п. 1).
 */
export type TerminalEvent = Event & {
  deviceId: string;
  serialNo: bigint;
  deviceNameSnapshot: string;
  major: number;
  minor: number;
  receivedAt: Date;
};

/**
 * Terminal events of a device — without the audit entries about it
 * (`device.eventsGap`, `device.connectionLost`…) that share the journal and
 * the `device_id` column.
 */
export async function terminalEventsOf(
  db: PrismaLike,
  deviceId: string,
  orderBy: Prisma.EventOrderByWithRelationInput[] = [{ serialNo: 'asc' }, { occurredAt: 'asc' }],
): Promise<TerminalEvent[]> {
  return (await db.event.findMany({ where: { deviceId, type: null }, orderBy })) as TerminalEvent[];
}
