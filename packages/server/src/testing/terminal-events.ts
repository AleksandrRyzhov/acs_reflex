import type { Event, Prisma } from '../../generated/prisma/client';
import type { PrismaLike } from '../database/transaction.types';
import { isapiEventKind } from '../modules/devices/driver/isapi-event-kinds';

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

/**
 * Строка журнала с видом события, как его пишет приём (ADR-0049, п. 5): у
 * события терминала — перевод кода драйвером, у записи аудита — без вида.
 * Для тестовых вставок в `events`/`events_archive` мимо приёма: CHECK
 * events_kind требует вид у строки терминала. Явно заданный `kind` не меняется.
 */
export function withEventKind<T extends { type?: string | null; major?: number | null; minor?: number | null; kind?: string | null }>(
  row: T,
): T & { kind: string | null } {
  if (row.kind !== undefined) return row as T & { kind: string | null };
  const terminal = (row.type ?? null) === null && typeof row.major === 'number' && typeof row.minor === 'number';
  return { ...row, kind: terminal ? isapiEventKind(row.major as number, row.minor as number) : null };
}
