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
    placementService = new DevicePlacementService(
      prisma as never,
      repository,
      devicesService,
      new PersonasRepository(),
      audit,
      domainEvents,
      outbox,
    );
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
    const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name } });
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

  it('зону, где стоит дверь, скрыть нельзя — territory.hasDoors со списком дверей', async () => {
    const office = await zone('Офис');
    const entrance = await door('Вход');
    const exit = await door('Выход');
    await placementService.save(entrance, { ...UNPLACED, territoryId: office, terminalDirection: 'in' }, actor);
    await placementService.save(exit, { ...UNPLACED, territoryId: office, terminalDirection: 'out' }, actor);

    const error = await expectRejects(() => territoriesService.remove(office, actor));
    expect(isAppException(error) && error.code).toBe('territory.hasDoors');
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

    await expectAppException(territoriesService.remove(hall, actor), 'territory.hasDoors');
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

  /** Предпросмотр последствий (шаг 138, ADR-0026, п. 9). */
  describe('preview', () => {
    let schedule: string;
    let department: string;
    let slot = 0;

    beforeAll(async () => {
      schedule = (await prisma.schedule.create({ data: { name: 'Круглосуточно' } })).id;
      department = (await prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    });

    afterEach(async () => {
      await prisma.persona.deleteMany();
      await prisma.accessGroupZone.deleteMany();
      await prisma.accessGroup.deleteMany();
    });

    async function accessGroup(name: string, people = 0): Promise<string> {
      const id = (await prisma.accessGroup.create({ data: { name, slot: ++slot } })).id;
      for (let i = 0; i < people; i++) {
        await prisma.persona.create({
          data: { lastName: 'Иванов', firstName: 'Иван', searchName: 'иванов иван', departmentId: department, accessGroupId: id },
        });
      }
      return id;
    }

    async function allDoors(accessGroupId: string, territoryId: number): Promise<void> {
      await prisma.accessGroupZone.create({ data: { accessGroupId, territoryId, scheduleId: schedule, allDoors: true } });
    }

    it('предпросмотр не пишет в БД', async () => {
      const office = await zone('Офис');
      const warehouse = await zone('Склад');
      const deviceId = await door('Вход');
      await placementService.save(deviceId, { ...UNPLACED, territoryId: office, terminalDirection: 'in' }, actor);
      await allDoors(await accessGroup('Склад', 2), warehouse);

      const before = { events: await prisma.event.count(), devices: await prisma.device.count() };
      const deviceBefore = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });

      const impact = await placementService.preview(deviceId, { ...UNPLACED, territoryId: warehouse, terminalDirection: 'in' });

      expect(impact.gains).toHaveLength(1);
      expect({ events: await prisma.event.count(), devices: await prisma.device.count() }).toEqual(before);
      expect(await prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).toEqual(deviceBefore);
    });

    it('смена только направлений — без последствий', async () => {
      const office = await zone('Офис');
      const hall = await zone('Холл');
      const deviceId = await door('Вход');
      await placementService.save(deviceId, { ...UNPLACED, territoryId: office, terminalDirection: 'in' }, actor);
      // Дверь пускает группу — но зона не меняется, поэтому и доступ тоже.
      await allDoors(await accessGroup('Офис', 3), office);

      expect(
        await placementService.preview(deviceId, {
          territoryId: office,
          outerTerritoryId: hall,
          terminalDirection: 'out',
          buttonDirection: 'in',
        }),
      ).toEqual({ gains: [], losses: [] });
    });

    it('перенос в зону с группой на все двери — gains с числом сотрудников', async () => {
      const office = await zone('Офис');
      const warehouse = await zone('Склад');
      const deviceId = await door('Вход');
      await placementService.save(deviceId, { ...UNPLACED, territoryId: office, terminalDirection: 'in' }, actor);
      // Группа уже пускает через дверь в старой зоне — её в gains нет.
      const staff = await accessGroup('Сотрудники', 1);
      await allDoors(staff, office);
      await allDoors(staff, warehouse);
      const cleaning = await accessGroup('Уборка', 4);
      await allDoors(cleaning, warehouse);
      const storekeepers = await accessGroup('Кладовщики', 2);
      await allDoors(storekeepers, warehouse);

      const impact = await placementService.preview(deviceId, { ...UNPLACED, territoryId: warehouse });

      expect(impact).toEqual({
        gains: [
          { accessGroupId: storekeepers, name: 'Кладовщики', personaCount: 2 },
          { accessGroupId: cleaning, name: 'Уборка', personaCount: 4 },
        ],
        losses: [],
      });

      // Неразмещённая дверь — «сейчас» пусто.
      const unplaced = await door('Ворота');
      expect((await placementService.preview(unplaced, { ...UNPLACED, territoryId: warehouse })).gains).toHaveLength(3);
    });

    it('уход из зоны, где дверь выбрана явно, — losses', async () => {
      const office = await zone('Офис');
      const warehouse = await zone('Склад');
      const deviceId = await door('Вход');
      await placementService.save(deviceId, { ...UNPLACED, territoryId: warehouse, terminalDirection: 'in' }, actor);
      const storekeepers = await accessGroup('Кладовщики', 30);
      await prisma.accessGroupZone.create({
        data: { accessGroupId: storekeepers, territoryId: warehouse, scheduleId: schedule, allDoors: false },
      });
      await prisma.accessGroupZoneDoor.create({ data: { accessGroupId: storekeepers, territoryId: warehouse, deviceId } });

      const expected = { gains: [], losses: [{ accessGroupId: storekeepers, name: 'Кладовщики', personaCount: 30 }] };
      expect(await placementService.preview(deviceId, { ...UNPLACED, territoryId: office })).toEqual(expected);
      // Снять с зоны — «станет» пусто.
      expect(await placementService.preview(deviceId, UNPLACED)).toEqual(expected);
    });

    it('удалённые сотрудники не считаются', async () => {
      const warehouse = await zone('Склад');
      const deviceId = await door('Вход');
      const storekeepers = await accessGroup('Кладовщики', 3);
      await allDoors(storekeepers, warehouse);
      const [first] = await prisma.persona.findMany({ where: { accessGroupId: storekeepers }, take: 1 });
      await prisma.persona.update({ where: { id: first!.id }, data: { deletedAt: new Date() } });
      // Группа, где все удалены, — в списке с нулём.
      const empty = await accessGroup('Уволенные', 1);
      await allDoors(empty, warehouse);
      await prisma.persona.updateMany({ where: { accessGroupId: empty }, data: { deletedAt: new Date() } });

      const impact = await placementService.preview(deviceId, { ...UNPLACED, territoryId: warehouse });

      expect(impact.gains).toEqual([
        { accessGroupId: storekeepers, name: 'Кладовщики', personaCount: 2 },
        { accessGroupId: empty, name: 'Уволенные', personaCount: 0 },
      ]);
    });
  });
});
