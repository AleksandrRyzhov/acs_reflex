import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { effectiveGrantsSql } from './effective-grants.sql';

interface GrantRow {
  access_group_id: string;
  device_id: string;
  schedule_id: string;
}

/**
 * `effectiveGrantsSql` — единственное «кто куда допущен» (ADR-0026, п. 4): строка
 * группы «зона + расписание» пускает через все двери зоны или только выбранные.
 */
describe('effectiveGrantsSql — кто куда допущен', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let day: string;
  let night: string;
  let slot = 0;

  beforeAll(async () => {
    database = await createIsolatedPrisma('effective-grants');
    prisma = database.prisma;
    day = (await prisma.schedule.create({ data: { name: 'День' } })).id;
    night = (await prisma.schedule.create({ data: { name: 'Ночь' } })).id;
  });

  afterAll(async () => {
    await database.close();
  });

  async function group(name: string): Promise<string> {
    return (await prisma.accessGroup.create({ data: { name: `${name} ${slot + 1}`, slot: ++slot } })).id;
  }

  async function zone(name: string): Promise<number> {
    return (await prisma.territory.create({ data: { name: `${name} ${slot}-${Math.random()}` } })).id;
  }

  async function door(name: string, territoryId: number | null): Promise<string> {
    return (await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: `${name} ${Math.random()}`, territoryId } })).id;
  }

  async function grants(scope?: Parameters<typeof effectiveGrantsSql>[0]): Promise<string[]> {
    const rows = await prisma.$queryRaw<GrantRow[]>`SELECT * FROM (${effectiveGrantsSql(scope)}) g`;
    return rows.map((row) => `${row.access_group_id}/${row.device_id}/${row.schedule_id}`).sort();
  }

  const triples = (...rows: Array<[string, string, string]>) => rows.map((row) => row.join('/')).sort();

  it('группа пускает через все двери зоны', async () => {
    const warehouse = await zone('Склад');
    const [gate, back] = [await door('Ворота', warehouse), await door('Задняя', warehouse)];
    const storekeepers = await group('Кладовщики');
    await prisma.accessGroupZone.create({
      data: { accessGroupId: storekeepers, territoryId: warehouse, scheduleId: day, allDoors: true },
    });

    expect(await grants({ accessGroupId: storekeepers })).toEqual(triples([storekeepers, gate, day], [storekeepers, back, day]));
  });

  it('новая дверь в зоне сразу пускает группу зоны', async () => {
    const office = await zone('Офис');
    const main = await door('Главный вход', office);
    const staff = await group('Сотрудники');
    await prisma.accessGroupZone.create({ data: { accessGroupId: staff, territoryId: office, scheduleId: day, allDoors: true } });
    expect(await grants({ accessGroupId: staff })).toEqual(triples([staff, main, day]));

    // Второе устройство размещают в зону — группу никто не правит.
    const second = await door('Второй вход', null);
    await prisma.device.update({ where: { id: second }, data: { territoryId: office } });

    expect(await grants({ deviceId: second })).toEqual(triples([staff, second, day]));
  });

  it('выбранные двери — только они', async () => {
    const office = await zone('Офис');
    const [chosen, other] = [await door('Выбранная', office), await door('Другая', office)];
    const guests = await group('Гости');
    await prisma.accessGroupZone.create({ data: { accessGroupId: guests, territoryId: office, scheduleId: night, allDoors: false } });
    await prisma.accessGroupZoneDoor.create({ data: { accessGroupId: guests, territoryId: office, deviceId: chosen } });

    expect(await grants({ accessGroupId: guests })).toEqual(triples([guests, chosen, night]));
    expect(await grants({ deviceId: other })).toEqual([]);
  });

  it('дверь без зоны никого не пускает', async () => {
    const office = await zone('Офис');
    const everyone = await group('Все');
    await prisma.accessGroupZone.create({ data: { accessGroupId: everyone, territoryId: office, scheduleId: day, allDoors: true } });
    const unplaced = await door('Неразмещённая', null);

    expect(await grants({ deviceId: unplaced })).toEqual([]);
  });

  it('сужение по устройству и по группе', async () => {
    const office = await zone('Офис');
    const warehouse = await zone('Склад');
    const [officeDoor, warehouseDoor] = [await door('Офис', office), await door('Склад', warehouse)];
    const [first, second, empty] = [await group('Первая'), await group('Вторая'), await group('Пустая')];
    await prisma.accessGroupZone.createMany({
      data: [
        { accessGroupId: first, territoryId: warehouse, scheduleId: day, allDoors: true },
        { accessGroupId: second, territoryId: warehouse, scheduleId: night, allDoors: true },
        { accessGroupId: second, territoryId: office, scheduleId: day, allDoors: true },
      ],
    });

    expect(await grants({ deviceId: warehouseDoor })).toEqual(triples([first, warehouseDoor, day], [second, warehouseDoor, night]));
    expect(await grants({ accessGroupId: second })).toEqual(
      triples([second, warehouseDoor, night], [second, officeDoor, day]),
    );
    expect(await grants({ accessGroupId: empty })).toEqual([]);

    // Оба сужения — пересечение, а не объединение.
    expect(await grants({ deviceId: officeDoor, accessGroupId: second })).toEqual(triples([second, officeDoor, day]));
    expect(await grants({ deviceId: officeDoor, accessGroupId: first })).toEqual([]);
  });

  it('не больше одной строки на пару группа-дверь', async () => {
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM (${effectiveGrantsSql()}) g GROUP BY g.access_group_id, g.device_id`;
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.every((row) => row.count === 1)).toBe(true);

    // Вторую строку той же зоны в группе не даёт PK (группа, зона).
    const office = await zone('Офис');
    const twice = await group('Дважды');
    await prisma.accessGroupZone.create({ data: { accessGroupId: twice, territoryId: office, scheduleId: day, allDoors: true } });
    await expectRejects(() =>
      prisma.accessGroupZone.create({ data: { accessGroupId: twice, territoryId: office, scheduleId: night, allDoors: true } }),
    );
  });
});
