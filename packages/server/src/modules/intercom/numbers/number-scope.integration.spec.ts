import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { numbersAllowedOn } from './number-scope.sql';

/**
 * `numbersAllowedOn` — единственное «какие номера можно набрать с терминала» (шаг 211).
 */
describe('numbersAllowedOn — откуда можно набрать номер', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let zone: number;
  let otherZone: number;
  let inZone: string;
  let alsoInZone: string;
  let elsewhere: string;
  let unplaced: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('intercom-number-scope');
    prisma = database.prisma;
    zone = (await prisma.territory.create({ data: { name: 'Цех' } })).id;
    otherZone = (await prisma.territory.create({ data: { name: 'Офис' } })).id;
    inZone = await device('В цехе', zone);
    alsoInZone = await device('Тоже в цехе', zone);
    elsewhere = await device('В офисе', otherZone);
    unplaced = await device('Без зоны', null);
  });

  afterAll(async () => {
    await database?.close();
  });

  async function device(name: string, territoryId: number | null): Promise<string> {
    return (await prisma.device.create({ data: { name, catalogModel: 'iflow.f-kd-3323pmc', territoryId } })).id;
  }

  async function number(value: string, links: { allTerminals?: boolean; devices?: string[]; territories?: number[] } = {}): Promise<string> {
    const row = await prisma.intercomNumber.create({
      data: { number: value, name: value, allTerminals: links.allTerminals ?? false },
    });
    if (links.devices) {
      await prisma.intercomNumberDevice.createMany({
        data: links.devices.map((deviceId) => ({ numberId: row.id, deviceId })),
      });
    }
    if (links.territories) {
      await prisma.intercomNumberTerritory.createMany({
        data: links.territories.map((territoryId) => ({ numberId: row.id, territoryId })),
      });
    }
    return row.id;
  }

  async function allowed(deviceId: string): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT allowed.id FROM (${numbersAllowedOn(deviceId)}) allowed`;
    return rows.map((row) => row.id).sort();
  }

  it('все терминалы', async () => {
    const id = await number('1', { allTerminals: true });
    expect(await allowed(inZone)).toContain(id);
    expect(await allowed(elsewhere)).toContain(id);
    expect(await allowed(unplaced)).toContain(id);
  });

  it('только выбранный терминал', async () => {
    const id = await number('2', { devices: [inZone] });
    expect(await allowed(inZone)).toContain(id);
    expect(await allowed(alsoInZone)).not.toContain(id);
    expect(await allowed(elsewhere)).not.toContain(id);
    expect(await allowed(unplaced)).not.toContain(id);
  });

  it('терминал зоны', async () => {
    const id = await number('3', { territories: [zone] });
    expect(await allowed(inZone)).toContain(id);
    expect(await allowed(alsoInZone)).toContain(id);
    expect(await allowed(elsewhere)).not.toContain(id);
    expect(await allowed(unplaced)).not.toContain(id);
  });

  it('терминал без размещения — только при `all_terminals` или явном выборе', async () => {
    const everyone = await number('4', { allTerminals: true });
    const picked = await number('6', { devices: [unplaced] });
    const byZone = await number('7', { territories: [zone] });
    const otherDoor = await number('8', { devices: [inZone] });

    const onUnplaced = await allowed(unplaced);
    expect(onUnplaced).toContain(everyone);
    expect(onUnplaced).toContain(picked);
    expect(onUnplaced).not.toContain(byZone);
    expect(onUnplaced).not.toContain(otherDoor);
  });
});
