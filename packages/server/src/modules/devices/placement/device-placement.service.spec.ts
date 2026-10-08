import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { isAppException, type SaveDevicePlacementDto } from '@reflex/shared';
import type { PrismaClient, User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectAppException } from '../../../testing/expect-app-exception';
import { expectRejects } from '../../../testing/expect-rejects';
import { AuditWriter } from '../../audit/audit.writer';
import { PasswordService } from '../../auth/password.service';
import { PersonasRepository } from '../../personas/personas.repository';
import { TerritoriesRepository } from '../../territories/territories.repository';
import { TerritoriesService } from '../../territories/territories.service';
import { DevicesRepository } from '../devices.repository';
import { DevicesService } from '../devices.service';
import { DeviceSyncRepository } from '../sync/device-sync.repository';
import { DevicePlacementService } from './device-placement.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются CHECK
 * `devices_placement` и запрет скрыть зону, где стоит дверь (шаг 131).
 */
describe('DevicePlacementService', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let placementService: DevicePlacementService;
  let territoriesService: TerritoriesService;
  let actor: User;

  const UNPLACED: SaveDevicePlacementDto = {
    territoryId: null,
    outerTerritoryId: null,
    terminalDirection: null,
    buttonDirection: null,
  };

  beforeAll(async () => {
    database = await createIsolatedPrisma('device-placement-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const outbox: OutboxPoker = { poke: () => undefined };
    const audit = new AuditWriter();
    const repository = new DevicesRepository();
    const devicesService = new DevicesService(
      prisma as never,
      repository,
      new DeviceSyncRepository(new PersonasRepository()),
      audit,
      domainEvents,
      outbox,
    );
    placementService = new DevicePlacementService(prisma as never, repository, devicesService, audit, domainEvents, outbox);
    territoriesService = new TerritoriesService(prisma as never, new TerritoriesRepository(), audit, domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-placement-${Date.now()}`,
        passwordHash: await new PasswordService().hash('Passw0rd!'),
        displayName: 'Тестовый актёр',
        isActive: true,
        isSuperadmin: true,
      },
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.device.deleteMany();
    await prisma.territory.deleteMany();
  });

  async function door(name = 'Вход'): Promise<string> {
    const device = await prisma.device.create({ data: { name } });
    return device.id;
  }

  async function zone(name: string): Promise<number> {
    const territory = await prisma.territory.create({ data: { name } });
    return territory.id;
  }

  const placementEvents = (deviceId: string) =>
    prisma.event.findMany({ where: { type: 'device.placementChanged', deviceId }, orderBy: { id: 'asc' } });

  it('размещение сохраняется и пишет device.placementChanged с описанием', async () => {
    const deviceId = await door('Вход');
    const office = await zone('Офис');

    const item = await placementService.save(
      deviceId,
      { territoryId: office, outerTerritoryId: null, terminalDirection: 'in', buttonDirection: 'out' },
      actor,
    );

    expect(item.placement).toEqual({
      territory: { id: office, name: 'Офис', deleted: false },
      outer: null,
      terminalDirection: 'in',
      buttonDirection: 'out',
    });
    const row = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(row.territoryId).toBe(office);
    expect(row.outerTerritoryId).toBeNull();
    expect(row.terminalDirection).toBe('in');
    expect(row.buttonDirection).toBe('out');

    const [event] = await placementEvents(deviceId);
    expect(event?.actorUserId).toBe(actor.id);
    expect(event?.summary).toBe(
      'Изменено размещение устройства Вход: дверь зоны «Офис» со стороны «Снаружи»: терминал — вход, кнопка — выход',
    );
    expect(await prisma.eventOutbox.count({ where: { eventId: event!.id } })).toBe(1);
  });

  it('повторное сохранение того же размещения ничего не пишет', async () => {
    const deviceId = await door();
    const office = await zone('Офис');
    const hall = await zone('Холл');
    const placement: SaveDevicePlacementDto = {
      territoryId: office,
      outerTerritoryId: hall,
      terminalDirection: 'in',
      buttonDirection: null,
    };

    await placementService.save(deviceId, placement, actor);
    const updatedAt = (await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).updatedAt;
    const item = await placementService.save(deviceId, placement, actor);

    expect(await placementEvents(deviceId)).toHaveLength(1);
    expect((await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).updatedAt).toEqual(updatedAt);
    expect(item.placement?.outer).toEqual({ id: hall, name: 'Холл', deleted: false });
    expect(item.placement?.buttonDirection).toBeNull();

    // Не размещённое устройство «снять с зоны» — тоже ничего.
    const other = await door('Выход');
    await placementService.save(other, UNPLACED, actor);
    expect(await placementEvents(other)).toHaveLength(0);
  });

  it('снять с зоны — все четыре колонки NULL', async () => {
    const deviceId = await door();
    const office = await zone('Офис');
    const hall = await zone('Холл');
    await placementService.save(
      deviceId,
      { territoryId: office, outerTerritoryId: hall, terminalDirection: 'in', buttonDirection: 'out' },
      actor,
    );

    const item = await placementService.save(deviceId, UNPLACED, actor);

    expect(item.placement).toBeNull();
    const row = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect([row.territoryId, row.outerTerritoryId, row.terminalDirection, row.buttonDirection]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    const events = await placementEvents(deviceId);
    expect(events.at(-1)?.summary).toBe('Изменено размещение устройства Вход: не размещено');
  });

  it('CHECK: направление без зоны отвергается БД', async () => {
    const deviceId = await door();
    const hall = await zone('Холл');

    await expectRejects(() => prisma.device.update({ where: { id: deviceId }, data: { terminalDirection: 'in' } }));
    await expectRejects(() => prisma.device.update({ where: { id: deviceId }, data: { buttonDirection: 'out' } }));
    await expectRejects(() => prisma.device.update({ where: { id: deviceId }, data: { outerTerritoryId: hall } }));
    // Только in / out.
    const office = await zone('Офис');
    await expectRejects(() =>
      prisma.device.update({ where: { id: deviceId }, data: { territoryId: office, terminalDirection: 'both' } }),
    );
  });

  it('CHECK: вторая сторона равна зоне — отказ БД', async () => {
    const deviceId = await door();
    const office = await zone('Офис');

    await expectRejects(() =>
      prisma.device.update({ where: { id: deviceId }, data: { territoryId: office, outerTerritoryId: office } }),
    );
  });

  it('скрытая зона — device.placementZoneMissing с fieldErrors.territoryId', async () => {
    const deviceId = await door();
    const hidden = await zone('Склад');
    await prisma.territory.update({ where: { id: hidden }, data: { deletedAt: new Date() } });

    const error = await expectRejects(() =>
      placementService.save(deviceId, { ...UNPLACED, territoryId: hidden, terminalDirection: 'in' }, actor),
    );
    expect(isAppException(error) && error.code).toBe('device.placementZoneMissing');
    expect(isAppException(error) && Object.keys(error.fieldErrors ?? {})).toEqual(['territoryId']);

    // Несуществующая вторая сторона — ошибка на своём поле.
    const office = await zone('Офис');
    const missing = await expectRejects(() =>
      placementService.save(deviceId, { ...UNPLACED, territoryId: office, outerTerritoryId: hidden + 1000 }, actor),
    );
    expect(isAppException(missing) && Object.keys(missing.fieldErrors ?? {})).toEqual(['outerTerritoryId']);

    const row = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(row.territoryId).toBeNull();
    expect(await placementEvents(deviceId)).toHaveLength(0);
  });

  it('зону, где стоит дверь, скрыть нельзя — territory.inUse со списком дверей', async () => {
    const office = await zone('Офис');
    const entrance = await door('Вход');
    const exit = await door('Выход');
    await placementService.save(entrance, { ...UNPLACED, territoryId: office, terminalDirection: 'in' }, actor);
    await placementService.save(exit, { ...UNPLACED, territoryId: office, terminalDirection: 'out' }, actor);

    const error = await expectRejects(() => territoriesService.remove(office, actor));
    expect(isAppException(error) && error.code).toBe('territory.inUse');
    expect(isAppException(error) && error.params?.devices).toBe('Вход, Выход');
    expect((await prisma.territory.findUniqueOrThrow({ where: { id: office } })).deletedAt).toBeNull();

    // Счётчик дверей зоны.
    expect((await territoriesService.get(office)).deviceCount).toBe(2);

    // Дверь снята — зону можно скрыть.
    await placementService.save(entrance, UNPLACED, actor);
    await placementService.save(exit, UNPLACED, actor);
    await territoriesService.remove(office, actor);
  });

  it('зону — вторую сторону двери скрыть нельзя', async () => {
    const office = await zone('Офис');
    const hall = await zone('Холл');
    const deviceId = await door('Вход');
    await placementService.save(deviceId, { ...UNPLACED, territoryId: office, outerTerritoryId: hall }, actor);

    await expectAppException(territoriesService.remove(hall, actor), 'territory.inUse');
    // Вторая сторона в счётчик дверей зоны не входит.
    expect((await territoriesService.get(hall)).deviceCount).toBe(0);
    expect((await territoriesService.get(office)).deviceCount).toBe(1);
  });

  it('несуществующее устройство — common.notFound', async () => {
    await expectAppException(
      placementService.save('00000000-0000-4000-8000-000000000000', UNPLACED, actor),
      'common.notFound',
    );
  });
});
