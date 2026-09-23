import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { isForeignKeyViolation, isUniqueViolation, violatedConstraint } from './prisma-errors';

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
    await prisma.device.create({ data: { name: 'Проходная 1' } });

    const error = await captureError(() => prisma.device.create({ data: { name: 'Проходная 1' } }));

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

  it('удаление устройства, на которое ссылается access_group_items — FK Restrict', async () => {
    const device = await prisma.device.create({ data: { name: 'Устройство с FK' } });
    const schedule = await prisma.schedule.create({ data: { name: 'Расписание' } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } });
    await prisma.accessGroupItem.create({
      data: { accessGroupId: accessGroup.id, deviceId: device.id, scheduleId: schedule.id },
    });

    const error = await captureError(() => prisma.device.delete({ where: { id: device.id } }));

    expect(isForeignKeyViolation(error)).toBe(true);
    expect(isUniqueViolation(error)).toBe(false);
    expect(violatedConstraint(error)).toBe('access_group_items_device_id_fkey');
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
