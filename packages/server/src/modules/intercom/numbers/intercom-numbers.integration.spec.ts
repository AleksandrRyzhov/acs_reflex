import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { isForeignKeyViolation, violatedConstraint } from '../../../common/database/prisma-errors';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Ограничения справочника номеров (шаг 211) — напрямую в БД, мимо Zod.
 */
describe('справочник номеров домофона — ограничения БД', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let users: string[];

  beforeAll(async () => {
    database = await createIsolatedPrisma('intercom-numbers');
    prisma = database.prisma;
    users = [];
    for (let index = 0; index < 17; index += 1) {
      const user = await prisma.user.create({
        data: { login: `n${index}`, passwordHash: 'x', displayName: `Оператор ${index}`, isActive: true },
      });
      users.push(user.id);
    }
  });

  afterAll(async () => {
    await database?.close();
  });

  async function number(value: string, name = 'Номер'): Promise<string> {
    return (await prisma.intercomNumber.create({ data: { number: value, name } })).id;
  }

  it('номер уникален', async () => {
    await number('5', 'Первый');
    await expectRejects(() => number('5', 'Второй'));
  });

  it('CHECK формата номера', async () => {
    await number('1');
    await number('1234');
    for (const value of ['0', '05', '00', '012', '12a', '']) {
      await expectRejects(() => number(value));
    }
    // Пробелы не название: длина после trim.
    await expectRejects(() => prisma.intercomNumber.create({ data: { number: '9', name: '   ' } }));
  });

  it('17-й адресат — отказ БД', async () => {
    const numberId = await number('20', 'Много');
    await prisma.intercomNumberRecipient.createMany({
      data: users.slice(0, 16).map((userId, index) => ({ numberId, slot: index + 1, userId })),
    });
    await expectRejects(() =>
      prisma.intercomNumberRecipient.create({ data: { numberId, slot: 17, userId: users[16]! } }),
    );
  });

  it('удаление учётной записи убирает её из адресатов', async () => {
    const numberId = await number('21', 'Один');
    const userId = users[0]!;
    await prisma.intercomNumberRecipient.create({ data: { numberId, slot: 1, userId } });
    await prisma.user.delete({ where: { id: userId } });
    expect(await prisma.intercomNumberRecipient.count({ where: { numberId } })).toBe(0);
    expect(await prisma.intercomNumber.findUnique({ where: { id: numberId } })).not.toBeNull();
  });

  it('удаление номера обнуляет «Центр» у терминала и общий', async () => {
    const numberId = await number('22', 'Центр');
    const device = await prisma.device.create({
      data: { name: 'Проходная центра', catalogModel: 'iflow.f-kd-3323pmc' },
    });
    await prisma.intercomSettings.update({ where: { id: 1 }, data: { centerNumberId: numberId } });
    await prisma.intercomDeviceSettings.create({ data: { deviceId: device.id, centerNumberId: numberId } });

    await prisma.intercomNumber.delete({ where: { id: numberId } });

    const settings = await prisma.intercomSettings.findUniqueOrThrow({ where: { id: 1 } });
    expect(settings.centerNumberId).toBeNull();
    const override = await prisma.intercomDeviceSettings.findUnique({ where: { deviceId: device.id } });
    expect(override).not.toBeNull();
    expect(override?.centerNumberId).toBeNull();
  });

  it('зона с номером не удаляется (`Restrict`)', async () => {
    const territory = await prisma.territory.create({ data: { name: 'Цех номеров' } });
    const numberId = await number('23', 'Цех');
    await prisma.intercomNumberTerritory.create({ data: { numberId, territoryId: territory.id } });

    const error = await expectRejects(() => prisma.territory.delete({ where: { id: territory.id } }));
    expect(isForeignKeyViolation(error)).toBe(true);
    expect(violatedConstraint(error)).toContain('intercom_number_territories');
    expect(await prisma.territory.findUnique({ where: { id: territory.id } })).not.toBeNull();
  });
});
