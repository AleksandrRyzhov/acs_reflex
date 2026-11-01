import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { AppException } from '@reflex/shared';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { expectRejects } from '../../testing/expect-rejects';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { PersonasRepository } from '../personas/personas.repository';
import { DevicesRepository } from './devices.repository';
import { DevicesService } from './devices.service';
import { DeviceSyncRepository } from './sync/device-sync.repository';
import { grantDeviceAccess } from '../../testing/access-grants';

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
    devicesService = new DevicesService(
      prisma as never,
      repository,
      new DeviceSyncRepository(new PersonasRepository()),
      new AuditWriter(),
      domainEvents,
      outbox,
    );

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
    await prisma.devicePersona.deleteMany();
    await prisma.persona.deleteMany();
    await prisma.department.deleteMany();
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.schedule.deleteMany();
    await prisma.device.deleteMany();
  });

  it('создание записывает устройство, событие device.created и запись в outbox', async () => {
    const created = await devicesService.create({ name: `Проходная-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);

    expect(created.name.startsWith('Проходная-')).toBe(true);
    expect(await prisma.device.count()).toBe(1);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'device.created' } });
    expect(event.deviceId).toBe(created.id);
    expect(event.actorUserId).toBe(actor.id);
    expect(await prisma.eventOutbox.count({ where: { eventId: event.id } })).toBe(1);
  });

  it('дубль названия отклоняется с device.nameTaken, в fieldErrors.name есть текст', async () => {
    const name = `Дубль-${Date.now()}`;
    await devicesService.create({ name, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);

    await expectAppException(devicesService.create({ name, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor), 'device.nameTaken');

    try {
      await devicesService.create({ name, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    } catch (error) {
      const appError = error as { fieldErrors?: Record<string, string> };
      expect(appError.fieldErrors?.name).toBeTruthy();
    }
  });

  it('переименование записывает device.updated; сохранение без изменений событий не пишет', async () => {
    const device = await devicesService.create({ name: `Было-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);

    const newName = `Стало-${Date.now()}`;
    await devicesService.update(device.id, { name: newName, passageConfirmation: 'presentation', passageKind: 'door' }, actor);
    expect(await prisma.event.count({ where: { type: 'device.updated' } })).toBe(1);

    await devicesService.update(device.id, { name: newName, passageConfirmation: 'presentation', passageKind: 'door' }, actor);
    expect(await prisma.event.count({ where: { type: 'device.updated' } })).toBe(1);
  });

  it('фиксация прохода: смена режима — device.settingsChanged; момент включения не сдвигается повторным сохранением', async () => {
    const name = `Датчик-${Date.now()}`;
    const device = await devicesService.create({ name, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    const settingsChanged = () => prisma.event.count({ where: { type: 'device.settingsChanged', deviceId: device.id } });
    const row = () => prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect((await row()).passageConfirmationSince).toBeNull();

    const updated = await devicesService.update(device.id, { name, passageConfirmation: 'doorSensor', passageKind: 'door' }, actor);
    expect(updated.passageConfirmation).toBe('doorSensor');
    expect(await settingsChanged()).toBe(1);
    const since = (await row()).passageConfirmationSince;
    expect(since).not.toBeNull();

    await devicesService.update(device.id, { name, passageConfirmation: 'doorSensor', passageKind: 'door' }, actor);
    expect(await settingsChanged()).toBe(1);
    expect((await row()).passageConfirmationSince).toEqual(since);
    // Не переименование: устройство не сверяется заново.
    expect(await prisma.event.count({ where: { type: 'device.updated', deviceId: device.id } })).toBe(0);

    await devicesService.update(device.id, { name, passageConfirmation: 'presentation', passageKind: 'door' }, actor);
    expect(await row()).toMatchObject({ passageConfirmation: 'presentation', passageConfirmationSince: null });
  });

  it('фиксация прохода: CHECK не даёт режиму по датчику остаться без момента включения', async () => {
    const device = await devicesService.create({ name: `Без момента-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    await expectRejects(() => prisma.device.update({ where: { id: device.id }, data: { passageConfirmation: 'doorSensor', passageKind: 'door' } }));
    await expectRejects(() => prisma.device.update({ where: { id: device.id }, data: { passageConfirmation: 'turnstile' } }));
  });

  it('удаление неиспользуемого устройства: строки нет, событие ссылается на него и хранит снапшот имени', async () => {
    const name = `Удаляемое-${Date.now()}`;
    const device = await devicesService.create({ name, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);

    await devicesService.remove(device.id, actor);

    expect(await prisma.device.findUnique({ where: { id: device.id } })).toBeNull();
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'device.deleted' } });
    // FK у журнала нет (ADR-0023, п. 6): журнал покажет имя по снимку, без ссылки.
    expect(event.deviceId).toBe(device.id);
    expect(event.deviceNameSnapshot).toBe(name);
  });

  it('устройство из группы доступа удалить нельзя', async () => {
    const device = await devicesService.create({ name: `В группе-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    const schedule = await prisma.schedule.create({ data: { name: `Расписание-${Date.now()}` } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    await grantDeviceAccess(prisma, { accessGroupId: accessGroup.id, deviceId: device.id, scheduleId: schedule.id });

    await expectAppException(devicesService.remove(device.id, actor), 'device.inUse');

    expect(await prisma.device.findUnique({ where: { id: device.id } })).not.toBeNull();
  });

  it('устройство из группы доступа удаляется с подтверждением: группа остаётся без него, в журнале — её изменение', async () => {
    const device = await devicesService.create({ name: `Из группы-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    const schedule = await prisma.schedule.create({ data: { name: `Расписание-${Date.now()}` } });
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    await grantDeviceAccess(prisma, { accessGroupId: accessGroup.id, deviceId: device.id, scheduleId: schedule.id });

    await devicesService.remove(device.id, actor, { detachAccessGroups: true });

    expect(await prisma.device.findUnique({ where: { id: device.id } })).toBeNull();
    expect(await prisma.accessGroup.findUnique({ where: { id: accessGroup.id } })).not.toBeNull();
    expect(await prisma.accessGroupZoneDoor.count({ where: { accessGroupId: accessGroup.id } })).toBe(0);
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'accessGroup.updated' } });
    expect(event.accessGroupId).toBe(accessGroup.id);
  });

  // Шаг 116: удаление устройства ничего не отзывает на терминале.
  async function deviceWithPeopleOnTerminal(applied: number, failedFirstWrite = 0) {
    const device = await devicesService.create({ name: `С людьми-${Date.now()}`, passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    const department = await prisma.department.create({ data: { name: `Цех-${Date.now()}`, parentId: null, depth: 0 } });
    // Группа — без этого устройства: люди остались на терминале после того,
    // как устройство убрали из группы, а сверка их ещё не сняла.
    const accessGroup = await prisma.accessGroup.create({ data: { name: `Группа-${Date.now()}`, slot: 1 } });
    for (let i = 0; i < applied + failedFirstWrite; i++) {
      const persona = await prisma.persona.create({
        data: {
          lastName: 'Иванов',
          firstName: 'Иван',
          searchName: 'иванов иван',
          departmentId: department.id,
          accessGroupId: accessGroup.id,
        },
      });
      await prisma.devicePersona.create({
        data: {
          deviceId: device.id,
          personaId: persona.id,
          // Первая запись не удалась — человека на терминале нет, только ошибка.
          ...(i < applied ? { appliedUserHash: 'hash' } : { errorClass: 'data', errorCode: 'device.rejected' }),
        },
      });
    }
    return device;
  }

  it('устройство, на терминале которого остаются записанные системой люди, без подтверждения не удаляется', async () => {
    const device = await deviceWithPeopleOnTerminal(2);

    const error = await devicesService.remove(device.id, actor).then(
      () => null,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(AppException);
    expect(error).toMatchObject({ code: 'device.notCleared', confirmable: true, params: { deviceId: device.id, count: 2 } });
    expect(await prisma.device.findUnique({ where: { id: device.id } })).not.toBeNull();
    expect(await prisma.event.count({ where: { type: 'device.deleted' } })).toBe(0);
  });

  it('с подтверждением «удалить, не очищая» устройство удаляется вместе с его состоянием синхронизации', async () => {
    const device = await deviceWithPeopleOnTerminal(1);

    await devicesService.remove(device.id, actor, { notCleared: true });

    expect(await prisma.device.findUnique({ where: { id: device.id } })).toBeNull();
    expect(await prisma.devicePersona.count({ where: { deviceId: device.id } })).toBe(0);
  });

  it('человек, чья первая запись на терминал не удалась, удалению устройства не мешает', async () => {
    const device = await deviceWithPeopleOnTerminal(0, 1);

    await devicesService.remove(device.id, actor);

    expect(await prisma.device.findUnique({ where: { id: device.id } })).toBeNull();
  });

  it('удаление пишет device_retirements: название, модель, серийный номер, MAC и курсор событий', async () => {
    const device = await devicesService.create({ name: 'Склад на списание', passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    await prisma.device.update({ where: { id: device.id }, data: { serialNumber: 'DS-RETIRE-1', macAddress: '88:de:39:00:00:01' } });
    const lastEventAt = new Date('2026-10-30T08:00:00Z');
    await prisma.deviceEventCursor.create({ data: { deviceId: device.id, epoch: 2, lastSerialNo: 4_000_000_000n, lastEventAt } });

    await devicesService.remove(device.id, actor);

    const row = await prisma.deviceRetirement.findFirstOrThrow({ where: { deviceId: device.id } });
    expect(row).toMatchObject({
      name: 'Склад на списание',
      catalogModel: 'iflow.f-kd-3323pmc',
      serialNumber: 'DS-RETIRE-1',
      macAddress: '88:de:39:00:00:01',
      lastSerialNo: 4_000_000_000n,
      lastEventAt,
    });
    expect(Math.abs(row.deletedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('курсор с resume_from (карантин не дочитан) — last_serial_no NULL; без курсора — тоже', async () => {
    const quarantined = await devicesService.create({ name: 'Заменённый', passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);
    await prisma.deviceEventCursor.create({ data: { deviceId: quarantined.id, epoch: 3, lastSerialNo: 0n, resumeFrom: new Date() } });
    const unread = await devicesService.create({ name: 'Не читавшийся', passageConfirmation: 'presentation', passageKind: 'door', catalogModel: 'iflow.f-kd-3323pmc' }, actor);

    await devicesService.remove(quarantined.id, actor);
    await devicesService.remove(unread.id, actor);

    expect((await prisma.deviceRetirement.findFirstOrThrow({ where: { deviceId: quarantined.id } })).lastSerialNo).toBeNull();
    expect(await prisma.deviceRetirement.findFirstOrThrow({ where: { deviceId: unread.id } })).toMatchObject({
      serialNumber: null,
      lastSerialNo: null,
      lastEventAt: null,
    });
  });
});
