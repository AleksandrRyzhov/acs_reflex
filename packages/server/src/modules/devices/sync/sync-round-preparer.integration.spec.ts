import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { PersonasRepository } from '../../personas/personas.repository';
import { PersonaPinsRepository } from '../../personas/pin/persona-pins.repository';
import { PinCipher } from '../../personas/pin/pin-cipher';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { DevicesRepository } from '../devices.repository';
import { DeviceSyncRepository } from './device-sync.repository';
import { DeviceTemplateAllocator } from './device-template-allocator';
import { DEFAULT_SYNC_ROUND_BUDGET } from './round-planner';
import { SyncRoundPreparer } from './sync-round-preparer';
import type { SyncRequest } from './sync-runner';
import { TerminalPins } from './terminal-pins';
import { grantDeviceAccess } from '../../../testing/access-grants';

/**
 * Step 111: the database part of a round — template numbers and both
 * reconciliations in one transaction, then the plan — on a real database.
 */
describe('Подготовка раунда синхронизации', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let preparer: SyncRoundPreparer;

  let departmentId: string;
  let scheduleId: string;
  let slot = 0;

  const ALL: SyncRequest = { reason: 'signal', scope: { kind: 'all' }, hot: [] };

  beforeAll(async () => {
    database = await createIsolatedPrisma('sync-round-preparer');
    prisma = database.prisma;
    const devices = new DevicesRepository();
    const sync = new DeviceSyncRepository(new PersonasRepository());
    const allocator = new DeviceTemplateAllocator(devices, new PersonasRepository(), sync);
    const pins = new TerminalPins(new PersonaPinsRepository(), new PinCipher(TEST_PIN_MASTER_KEY));
    preparer = new SyncRoundPreparer(prisma as unknown as PrismaService, devices, allocator, sync, DEFAULT_SYNC_ROUND_BUDGET, pins);
    departmentId = (await prisma.department.create({ data: { name: 'Производство', parentId: null, depth: 0 } })).id;
    scheduleId = (
      await prisma.schedule.create({
        data: { name: 'Рабочие часы', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1080, slot: 1 }] } },
      })
    ).id;
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await prisma.devicePersona.deleteMany();
    await prisma.deviceTemplate.deleteMany();
    await prisma.persona.deleteMany();
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.deviceCapabilities.deleteMany();
    await prisma.device.deleteMany();
  });

  /** F-KD-3323PMC capabilities; `profile: false` — the terminal did not report the name limit. */
  async function createDevice(options: { profile?: boolean; last?: number } = {}) {
    const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
    await prisma.deviceCapabilities.create({
      data: {
        deviceId: device.id,
        firmwareVersion: 'V4.48.40',
        templateNoFirst: 3,
        templateNoLast: options.last ?? 128,
        employeeNoMaxLength: 32,
        nameMaxBytes: options.profile === false ? null : 128,
        validMinDate: new Date('2000-01-01T00:00:00Z'),
        validMaxDate: new Date('2037-12-31T00:00:00Z'),
      },
    });
    return device;
  }

  async function createGroup(name: string, deviceId: string) {
    const group = await prisma.accessGroup.create({ data: { name, slot: ++slot } });
    await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId, scheduleId });
    return group;
  }

  async function createPersona(accessGroupId: string) {
    return prisma.persona.create({
      data: { lastName: 'Иванов', firstName: 'Иван', searchName: 'иванов иван', departmentId, accessGroupId },
    });
  }

  it('новая группа: номер выдан, в плане — её шаблон и её люди на этот номер', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const persona = await createPersona(group.id);

    const { plan, errors } = await preparer.prepare(device.id, ALL);

    expect(errors).toEqual([]);
    const row = await prisma.deviceTemplate.findFirstOrThrow({ where: { deviceId: device.id } });
    expect(row).toMatchObject({ templateNo: 3, accessGroupId: group.id, state: 'active' });
    expect(plan!.templates).toEqual([expect.objectContaining({ templateNo: 3, accessGroupId: group.id, scheduleId })]);
    expect(plan!.users).toEqual([expect.objectContaining({ kind: 'add', personaId: persona.id })]);
    expect(plan!.users[0]!.desired.templateNo).toBe(3);
  });

  it('точечный раунд: только сотрудники из запроса, «горячий» — первым', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const a = await createPersona(group.id);
    const b = await createPersona(group.id);
    await createPersona(group.id);

    const { plan } = await preparer.prepare(device.id, {
      reason: 'signal',
      scope: { kind: 'personas', personaIds: [a.id, b.id] },
      hot: [b.id],
    });

    expect(plan!.users.map((user) => user.personaId)).toEqual([b.id, a.id]);
  });

  it('кончились номера: группы с номером спланированы, ошибка — для статуса устройства', async () => {
    const device = await createDevice({ last: 3 });
    const first = await createGroup('А-офис', device.id);
    const second = await createGroup('Б-склад', device.id);
    const inFirst = await createPersona(first.id);
    await createPersona(second.id);

    const { plan, errors } = await preparer.prepare(device.id, ALL);

    expect(errors.map((error) => error.code)).toEqual(['device.templateNumbersExhausted']);
    expect(plan!.users.map((user) => user.personaId)).toEqual([inFirst.id]);
  });

  it('терминал не сообщил лимит имени — людей не планируем и не угадываем', async () => {
    const device = await createDevice({ profile: false });
    await createPersona((await createGroup('Офис', device.id)).id);

    const { plan, errors } = await preparer.prepare(device.id, ALL);

    expect(plan).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.code).toBe('device.unsupported');
    expect(errors[0]!.params).toMatchObject({ deviceId: device.id, features: 'UserInfo.name' });
    // Nothing was allocated either: the round did not get that far.
    expect(await prisma.deviceTemplate.count()).toBe(0);
  });

  it('устройство удалено — пустой результат, не ошибка', async () => {
    expect(await preparer.prepare('00000000-0000-4000-8000-000000000000', ALL)).toEqual({ plan: null, profile: null, errors: [], faceRetries: new Map() });
  });
});
