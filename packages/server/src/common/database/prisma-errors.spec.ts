import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import {
  isForeignKeyViolation,
  isMissingEventsPartition,
  isMissingJournalPartition,
  isQueryCanceled,
  isUniqueViolation,
  violatedConstraint,
} from './prisma-errors';

/**
 * Интеграционный тест на реальные нарушения ограничений — форма
 * `error.meta` у Prisma 7 + PrismaPg документацией не описана
 * (см. JSDoc в prisma-errors.ts), поэтому проверяется на настоящей БД.
 */
describe('prisma-errors', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    database = await createIsolatedPrisma('prisma-errors');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  it('дубль devices.name — обычный уникальный индекс', async () => {
    await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная 1' } });

    const error = await captureError(() => prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная 1' } }));

    expect(isUniqueViolation(error)).toBe(true);
    expect(isForeignKeyViolation(error)).toBe(false);
    expect(violatedConstraint(error)).toBe('devices_name_key');
  });

  it('два корневых подразделения с одним именем — частичный индекс', async () => {
    await prisma.department.create({ data: { name: 'Головной офис' } });

    const error = await captureError(() =>
      prisma.department.create({ data: { name: 'Головной офис' } }),
    );

    expect(isUniqueViolation(error)).toBe(true);
    expect(violatedConstraint(error)).toBe('departments_unique_root_name');
  });

  it('удаление расписания, на которое ссылается access_group_zones — FK Restrict', async () => {
    const territory = await prisma.territory.create({ data: { name: 'Зона с FK' } });
    const schedule = await prisma.schedule.create({ data: { name: 'Расписание' } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } });
    await prisma.accessGroupZone.create({
      data: { accessGroupId: accessGroup.id, territoryId: territory.id, scheduleId: schedule.id, allDoors: true },
    });

    const error = await captureError(() => prisma.schedule.delete({ where: { id: schedule.id } }));

    expect(isForeignKeyViolation(error)).toBe(true);
    expect(isUniqueViolation(error)).toBe(false);
    expect(violatedConstraint(error)).toBe('access_group_zones_schedule_id_fkey');
  });

  it('отмена по statement_timeout — 57014 (отчёты, шаг 141)', async () => {
    const error = await captureError(() =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '50ms'`;
        await tx.$queryRaw`SELECT pg_sleep(2)`;
      }),
    );

    expect(isQueryCanceled(error)).toBe(true);
    expect(isUniqueViolation(error)).toBe(false);
  });

  it('строка без партиции — в events и в events_archive (шаг 234); CHECK — не «нет партиции»', async () => {
    const at = new Date(Date.UTC(1990, 0, 10));
    const journal = await captureError(() => prisma.event.create({ data: { occurredAt: at, type: 'system.started', summary: 'x' } }));
    const archive = await captureError(() =>
      prisma.eventArchive.create({ data: { id: 1n, occurredAt: at, type: 'system.started', summary: 'x' } }),
    );
    const check = await captureError(() => prisma.event.create({ data: { type: 'system.started' } }));

    expect(isMissingJournalPartition(journal)).toBe(true);
    expect(isMissingEventsPartition(journal)).toBe(true);
    expect(isMissingJournalPartition(archive)).toBe(true);
    expect(isMissingJournalPartition(check)).toBe(false);
    expect(isMissingJournalPartition(new Error('no partition of relation "events"'))).toBe(false);
  });
});

async function captureError(operation: () => Promise<unknown>): Promise<unknown> {
  try {
    await operation();
  } catch (error) {
    return error;
  }
  throw new Error('ожидалось исключение');
}
