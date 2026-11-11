import type { PrismaClient } from '../../generated/prisma/client';
import type { EventsArchiveState } from '../modules/events/events-archive-state';
import { boundsConstraintName, partitionName } from '../modules/events/events-partition.service';

/**
 * Переносит месяц журнала в архив голым SQL — `DETACH` от `events`, `ATTACH` к
 * `events_archive` (ADR-0047, п. 8). Только для тестов шага 234: сервиса переноса
 * ещё нет (шаг 235). Партиции месяца нет — создаётся пустой, с CHECK границ.
 *
 * `state` — перечитать границу после переноса, как сделает сервис; `null` —
 * оставить её устаревшей (тест «перенос посреди приёма»).
 */
export async function moveMonthToArchiveForTest(
  prisma: PrismaClient,
  month: Date,
  state: EventsArchiveState | null,
): Promise<void> {
  const from = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const name = partitionName(from);
  const bounds = `FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`;

  await prisma.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS "${name}" PARTITION OF "events" (` +
      `CONSTRAINT "${boundsConstraintName(name)}" CHECK (occurred_at >= '${from.toISOString()}' AND occurred_at < '${to.toISOString()}')` +
      `) ${bounds}`,
  );
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`ALTER TABLE "events" DETACH PARTITION "${name}"`),
    prisma.$executeRawUnsafe(`ALTER TABLE "events_archive" ATTACH PARTITION "${name}" ${bounds}`),
  ]);
  if (state !== null) await state.refresh();
}
