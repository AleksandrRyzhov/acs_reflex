import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { SchedulesRepository } from './schedules.repository';
import { SchedulesService } from './schedules.service';
import { expectRejects } from '../../testing/expect-rejects';
import { grantDeviceAccess } from '../../testing/access-grants';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * уникальный индекс имени, полная замена интервалов и запрет удаления
 * расписания из группы доступа.
 */
describe('SchedulesService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let schedulesService: SchedulesService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('schedules-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const repository = new SchedulesRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    schedulesService = new SchedulesService(prisma as never, repository, new AuditWriter(), domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-schedules-${Date.now()}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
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
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.device.deleteMany();
    await prisma.schedule.deleteMany();
  });

  it('создание сохраняет интервалы и записывает событие schedule.created', async () => {
    const created = await schedulesService.create(
      {
        name: `Рабочее-${Date.now()}`,
        description: null,
        intervals: [
          { weekday: 1, startMinute: 540, endMinute: 1080 },
          { weekday: 2, startMinute: 540, endMinute: 1080 },
        ],
      },
      actor,
    );

    expect(created.intervals).toHaveLength(2);
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'schedule.created' } });
    expect(event.scheduleId).toBe(created.id);
  });

  it('изменение заменяет интервалы целиком — старых в таблице не осталось', async () => {
    const created = await schedulesService.create(
      { name: `Было-${Date.now()}`, description: null, intervals: [{ weekday: 1, startMinute: 0, endMinute: 60 }] },
      actor,
    );

    await schedulesService.update(
      created.id,
      {
        name: created.name,
        description: null,
        intervals: [
          { weekday: 3, startMinute: 100, endMinute: 200 },
          { weekday: 4, startMinute: 300, endMinute: 400 },
        ],
      },
      actor,
    );

    const intervals = await prisma.scheduleInterval.findMany({ where: { scheduleId: created.id } });
    expect(intervals).toHaveLength(2);
    expect(intervals.some((interval) => interval.weekday === 1)).toBe(false);
  });

  it('сохранение без изменений событий не пишет', async () => {
    const intervals = [{ weekday: 1, startMinute: 0, endMinute: 60 }];
    const created = await schedulesService.create(
      { name: `Неизменное-${Date.now()}`, description: null, intervals },
      actor,
    );
    expect(await prisma.event.count({ where: { type: 'schedule.updated' } })).toBe(0);

    await schedulesService.update(created.id, { name: created.name, description: null, intervals }, actor);

    expect(await prisma.event.count({ where: { type: 'schedule.updated' } })).toBe(0);
  });

  it('дубль названия отклоняется с schedule.nameTaken, в fieldErrors.name есть текст', async () => {
    const name = `Дубль-${Date.now()}`;
    await schedulesService.create({ name, description: null, intervals: [] }, actor);

    await expectAppException(
      schedulesService.create({ name, description: null, intervals: [] }, actor),
      'schedule.nameTaken',
    );

    try {
      await schedulesService.create({ name, description: null, intervals: [] }, actor);
    } catch (error) {
      const appError = error as { fieldErrors?: Record<string, string> };
      expect(appError.fieldErrors?.name).toBeTruthy();
    }
  });

  it('расписание из группы доступа удалить нельзя', async () => {
    const schedule = await schedulesService.create(
      { name: `В группе-${Date.now()}`, description: null, intervals: [] },
      actor,
    );
    const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: `Устройство-${Date.now()}` } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    await grantDeviceAccess(prisma, { accessGroupId: accessGroup.id, deviceId: device.id, scheduleId: schedule.id });

    await expectAppException(schedulesService.remove(schedule.id, actor), 'schedule.inUse');

    try {
      await schedulesService.remove(schedule.id, actor);
    } catch (error) {
      const appError = error as { params?: { accessGroups?: string } };
      expect(appError.params?.accessGroups).toBe(accessGroup.name);
    }

    expect(await prisma.schedule.findUnique({ where: { id: schedule.id } })).not.toBeNull();
  });

  it('расписание из строки группы удалить нельзя', async () => {
    // Строка «все двери» пустой зоны: ни одной двери, но расписание держит она.
    const schedule = await schedulesService.create({ name: `Строка-${Date.now()}`, description: null, intervals: [] }, actor);
    const zone = await prisma.territory.create({ data: { name: `Пустая-${Date.now()}` } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    await prisma.accessGroupZone.create({
      data: { accessGroupId: accessGroup.id, territoryId: zone.id, scheduleId: schedule.id, allDoors: true },
    });

    await expectAppException(schedulesService.remove(schedule.id, actor), 'schedule.inUse');
    const error = (await expectRejects(() => schedulesService.remove(schedule.id, actor))) as {
      params?: { accessGroups?: string };
    };

    expect(error.params?.accessGroups).toBe(accessGroup.name);
    expect(await prisma.schedule.findUnique({ where: { id: schedule.id } })).not.toBeNull();
  });

  it('счётчик групп у расписания — различные группы', async () => {
    const schedule = await schedulesService.create({ name: `Счётчик-${Date.now()}`, description: null, intervals: [] }, actor);
    const zones = await Promise.all(
      ['А', 'Б', 'В'].map((name) => prisma.territory.create({ data: { name: `Счётчик-${name}-${Date.now()}` } })),
    );
    const many = await prisma.accessGroup.create({ data: { name: `Три зоны-${Date.now()}`, slot: 1 } });
    const one = await prisma.accessGroup.create({ data: { name: `Одна зона-${Date.now()}`, slot: 2 } });
    // Одна группа берёт расписание в трёх зонах, другая — в одной: групп две, а не четыре.
    await prisma.accessGroupZone.createMany({
      data: [
        ...zones.map((zone) => ({ accessGroupId: many.id, territoryId: zone.id, scheduleId: schedule.id, allDoors: true })),
        { accessGroupId: one.id, territoryId: zones[0]!.id, scheduleId: schedule.id, allDoors: true },
      ],
    });

    expect((await schedulesService.get(schedule.id)).accessGroupCount).toBe(2);
    expect((await schedulesService.list()).find((item) => item.id === schedule.id)?.accessGroupCount).toBe(2);
  });

  it('удаление неиспользуемого расписания удаляет и его интервалы (каскад)', async () => {
    const created = await schedulesService.create(
      { name: `Удаляемое-${Date.now()}`, description: null, intervals: [{ weekday: 1, startMinute: 0, endMinute: 60 }] },
      actor,
    );

    await schedulesService.remove(created.id, actor);

    expect(await prisma.schedule.findUnique({ where: { id: created.id } })).toBeNull();
    expect(await prisma.scheduleInterval.count({ where: { scheduleId: created.id } })).toBe(0);
  });

  it('сохранение через сервис назначает slot в порядке времени начала', async () => {
    const created = await schedulesService.create(
      {
        name: `Слоты-${Date.now()}`,
        description: null,
        intervals: [
          { weekday: 1, startMinute: 600, endMinute: 700 },
          { weekday: 1, startMinute: 0, endMinute: 60 },
          { weekday: 2, startMinute: 100, endMinute: 200 },
        ],
      },
      actor,
    );

    const intervals = await prisma.scheduleInterval.findMany({
      where: { scheduleId: created.id },
      orderBy: { startMinute: 'asc' },
    });

    const monday = intervals.filter((interval) => interval.weekday === 1);
    expect(monday.find((interval) => interval.startMinute === 0)?.slot).toBe(1);
    expect(monday.find((interval) => interval.startMinute === 600)?.slot).toBe(2);
    const tuesday = intervals.find((interval) => interval.weekday === 2);
    expect(tuesday?.slot).toBe(1);
  });

  it('БД не допускает девятый интервал в день — CHECK на диапазон slot', async () => {
    const created = await schedulesService.create(
      { name: `Лимит-${Date.now()}`, description: null, intervals: [] },
      actor,
    );

    await expectRejects(async () => {
      await prisma.scheduleInterval.create({
        data: { scheduleId: created.id, weekday: 1, startMinute: 0, endMinute: 10, slot: 9 },
      });
    });
  });

  it('номер интервала внутри дня уникален', async () => {
    const created = await schedulesService.create(
      { name: `Уникальность-${Date.now()}`, description: null, intervals: [] },
      actor,
    );
    await prisma.scheduleInterval.create({
      data: { scheduleId: created.id, weekday: 1, startMinute: 0, endMinute: 10, slot: 1 },
    });

    await expectRejects(async () => {
      await prisma.scheduleInterval.create({
        data: { scheduleId: created.id, weekday: 1, startMinute: 20, endMinute: 30, slot: 1 },
      });
    });
  });

  it('параллельные изменения одного расписания не смешивают интервалы', async () => {
    const created = await schedulesService.create(
      { name: `Гонка-${Date.now()}`, description: null, intervals: [{ weekday: 1, startMinute: 0, endMinute: 60 }] },
      actor,
    );

    const setA = [{ weekday: 2, startMinute: 10, endMinute: 20 }];
    const setB = [{ weekday: 3, startMinute: 30, endMinute: 40 }];

    await Promise.all([
      schedulesService.update(created.id, { name: created.name, description: null, intervals: setA }, actor),
      schedulesService.update(created.id, { name: created.name, description: null, intervals: setB }, actor),
    ]);

    const intervals = await prisma.scheduleInterval.findMany({ where: { scheduleId: created.id } });
    expect(intervals).toHaveLength(1);
    const weekdays = intervals.map((interval) => interval.weekday);
    expect(weekdays[0] === 2 || weekdays[0] === 3).toBe(true);
  });
});
