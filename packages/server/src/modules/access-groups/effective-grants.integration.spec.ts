import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { effectiveGrantsSql } from './effective-grants.sql';

interface GrantRow {
  access_group_id: string;
  device_id: string;
  schedule_id: string;
}

/**
 * Шаг 136: `effectiveGrantsSql` — единственное «кто куда допущен» (ADR-0026, п. 4).
 * Пока фрагмент читает `access_group_items`, эталон — сама таблица.
 */
describe('effectiveGrantsSql — кто куда допущен', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const groups: string[] = [];
  const devices: string[] = [];

  beforeAll(async () => {
    database = await createIsolatedPrisma('effective-grants');
    prisma = database.prisma;

    const day = await prisma.schedule.create({ data: { name: 'День' } });
    const night = await prisma.schedule.create({ data: { name: 'Ночь' } });
    for (const [slot, name] of ['Кладовщики', 'Охрана', 'Пустая'].entries()) {
      groups.push((await prisma.accessGroup.create({ data: { name, slot: slot + 1 } })).id);
    }
    for (const name of ['Склад', 'Проходная', 'Без групп']) {
      devices.push((await prisma.device.create({ data: { name } })).id);
    }
    // Кладовщики — склад днём; охрана — склад ночью и проходная днём; пустая группа и третья дверь — без строк.
    await prisma.accessGroupItem.createMany({
      data: [
        { accessGroupId: groups[0]!, deviceId: devices[0]!, scheduleId: day.id },
        { accessGroupId: groups[1]!, deviceId: devices[0]!, scheduleId: night.id },
        { accessGroupId: groups[1]!, deviceId: devices[1]!, scheduleId: day.id },
      ],
    });
  });

  afterAll(async () => {
    await database.close();
  });

  async function grants(scope?: Parameters<typeof effectiveGrantsSql>[0]): Promise<string[]> {
    const rows = await prisma.$queryRaw<GrantRow[]>`SELECT * FROM (${effectiveGrantsSql(scope)}) g`;
    return rows.map((row) => `${row.access_group_id}/${row.device_id}/${row.schedule_id}`).sort();
  }

  async function reference(where: { deviceId?: string; accessGroupId?: string } = {}): Promise<string[]> {
    const rows = await prisma.accessGroupItem.findMany({ where });
    return rows.map((row) => `${row.accessGroupId}/${row.deviceId}/${row.scheduleId}`).sort();
  }

  it('effectiveGrantsSql повторяет состав групп', async () => {
    const all = await grants();

    expect(all).toHaveLength(3);
    expect(all).toEqual(await reference());
  });

  it('сужение по устройству и по группе', async () => {
    expect(await grants({ deviceId: devices[0]! })).toEqual(await reference({ deviceId: devices[0]! }));
    expect(await grants({ deviceId: devices[0]! })).toHaveLength(2);
    expect(await grants({ deviceId: devices[2]! })).toEqual([]);

    expect(await grants({ accessGroupId: groups[1]! })).toEqual(await reference({ accessGroupId: groups[1]! }));
    expect(await grants({ accessGroupId: groups[1]! })).toHaveLength(2);
    expect(await grants({ accessGroupId: groups[2]! })).toEqual([]);

    // Оба сужения — пересечение, а не объединение.
    const both = { deviceId: devices[1]!, accessGroupId: groups[1]! };
    expect(await grants(both)).toEqual(await reference(both));
    expect(await grants(both)).toHaveLength(1);
    expect(await grants({ deviceId: devices[1]!, accessGroupId: groups[0]! })).toEqual([]);
  });

  it('не больше одной строки на пару группа-устройство', async () => {
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM (${effectiveGrantsSql()}) g GROUP BY g.access_group_id, g.device_id`;

    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.count === 1)).toBe(true);
  });
});
