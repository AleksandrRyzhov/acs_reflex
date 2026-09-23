import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { DevicesRepository } from './devices.repository';
import { DevicesService } from './devices.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * уникальный индекс имени и запрет удаления устройства из группы доступа.
 */
describe('DevicesService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let devicesService: DevicesService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('devices-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const repository = new DevicesRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    devicesService = new DevicesService(prisma as never, repository, new AuditWriter(), domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-devices-${Date.now()}`,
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
    await prisma.accessGroupItem.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.schedule.deleteMany();
    await prisma.device.deleteMany();
  });

  it('создание записывает устройство, событие device.created и запись в outbox', async () => {
    const created = await devicesService.create({ name: `Проходная-${Date.now()}` }, actor);

    expect(created.name.startsWith('Проходная-')).toBe(true);
    expect(await prisma.device.count()).toBe(1);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'device.created' } });
    expect(event.deviceId).toBe(created.id);
    expect(event.actorUserId).toBe(actor.id);
    expect(await prisma.eventOutbox.count({ where: { eventId: event.id } })).toBe(1);
  });

  it('дубль названия отклоняется с device.nameTaken, в fieldErrors.name есть текст', async () => {
    const name = `Дубль-${Date.now()}`;
    await devicesService.create({ name }, actor);

    await expectAppException(devicesService.create({ name }, actor), 'device.nameTaken');

    try {
      await devicesService.create({ name }, actor);
    } catch (error) {
      const appError = error as { fieldErrors?: Record<string, string> };
      expect(appError.fieldErrors?.name).toBeTruthy();
    }
  });

  it('переименование записывает device.updated; сохранение без изменений событий не пишет', async () => {
    const device = await devicesService.create({ name: `Было-${Date.now()}` }, actor);

    const newName = `Стало-${Date.now()}`;
    await devicesService.update(device.id, { name: newName }, actor);
    expect(await prisma.event.count({ where: { type: 'device.updated' } })).toBe(1);

    await devicesService.update(device.id, { name: newName }, actor);
    expect(await prisma.event.count({ where: { type: 'device.updated' } })).toBe(1);
  });

  it('удаление неиспользуемого устройства: строки нет, deviceId в событии null, снапшот имени сохранён', async () => {
    const name = `Удаляемое-${Date.now()}`;
    const device = await devicesService.create({ name }, actor);

    await devicesService.remove(device.id, actor);

    expect(await prisma.device.findUnique({ where: { id: device.id } })).toBeNull();
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'device.deleted' } });
    expect(event.deviceId).toBeNull();
    expect(event.deviceNameSnapshot).toBe(name);
  });

  it('устройство из группы доступа удалить нельзя', async () => {
    const device = await devicesService.create({ name: `В группе-${Date.now()}` }, actor);
    const schedule = await prisma.schedule.create({ data: { name: `Расписание-${Date.now()}` } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    await prisma.accessGroupItem.create({
      data: { accessGroupId: accessGroup.id, deviceId: device.id, scheduleId: schedule.id },
    });

    await expectAppException(devicesService.remove(device.id, actor), 'device.inUse');

    expect(await prisma.device.findUnique({ where: { id: device.id } })).not.toBeNull();
  });
});
