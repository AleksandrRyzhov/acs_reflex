import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceAdoptionInspection, DeviceItem, ErrorResponse, SaveDeviceConnectionDto } from '@reflex/shared';
import { zonesPayload } from '../../../testing/access-grants';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { SyncTrigger } from '../sync/sync-trigger';

const MINUTE = 60_000;
const SERIAL = 'DS-ADOPT-0116';
const REPLACEMENT_SERIAL = 'DS-ADOPT-0116-NEW';

/**
 * Step 116: adoption, replacement and deletion of a device against the fake
 * terminal (stage2 plan, «Принятие устройства, чужие люди, замена»; сквозные
 * сценарии 10 и 20). One device for the file, the tests go in order: the
 * device is found with strangers on it, adopted, replaced, adopted again,
 * taken out of its group and deleted.
 */
describe('Принятие устройства и замена (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let deviceId: string;
  let accessGroupId: string;
  let employee: { id: string; terminalNo: number };

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    // Poll only: the stream is not what this file is about.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    // Another program's people — numbered its own way; one of them even
    // with a number the system could give to its own employee.
    fake.accessRights.addUser('1');
    fake.accessRights.addUser('A77');
    fake.accessRights.addCard('A77', '5550001');

    e2e = await createE2eApp('device-adoption', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(connectionSettings),
    });
    manager = await e2e.operator([
      'devices.manage',
      'devices.view',
      'accessGroups.manage',
      'accessGroups.view',
      'personas.view',
      'personas.create',
    ]);

    const created = await manager.post<DeviceItem>('/devices', { name: 'Проходная принятия' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await manager.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);

    const departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    const scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;
    const group = await manager.post<{ id: string }>('/access-groups', { name: 'Основная', zones: await zonesPayload(e2e.prisma, [{ deviceId, scheduleId }]) });
    expect(group.status).toBe(201);
    accessGroupId = group.body.id;
    const persona = await manager.post<{ id: string }>('/personas', {
      lastName: 'Свой',
      firstName: 'Иван',
      middleName: '',
      personnelNumber: '',
      departmentId,
      accessGroupId,
      phone: '',
      note: '',
      validFrom: null,
      validUntil: null,
    });
    expect(persona.status).toBe(201);
    const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: persona.body.id } });
    employee = { id: row.id, terminalNo: row.terminalNo };

    await tick();
    await settled();
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  const settled = () => e2e.get(SyncTrigger).whenIdle();
  const device = () => e2e.prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
  const journal = async (type: string) =>
    e2e.prisma.event.findMany({ where: { deviceId, type }, orderBy: { id: 'asc' } });
  const inspect = () => manager.post<DeviceAdoptionInspection>(`/devices/${deviceId}/adoption/inspect`, {});
  /** «Очистить терминал» (step 221 keeps the old adoption as this mode); `own` — ours among `expectedPersons`. */
  const adopt = (dto: { expectedPersons: number; serialNumber: string | null; own?: number }) =>
    manager.post<DeviceItem & ErrorResponse>(`/devices/${deviceId}/adoption`, {
      mode: 'clear',
      expected: { persons: dto.expectedPersons, own: dto.own ?? 0, ownElsewhere: 0, strangers: dto.expectedPersons - (dto.own ?? 0) },
      serialNumber: dto.serialNumber,
    });
  const strangers = () => fake.accessRights.users.map((user) => user.employeeNo).sort();

  it('непринятое устройство на связи, но система на него ничего не пишет и проходов не читает', async () => {
    expect((await e2e.get(DeviceConnections).status(deviceId)).state).toBe('online');
    expect((await device()).adoptionState).toBe('new');

    expect(strangers()).toEqual(['1', 'A77']);
    // Number 1 may well be our employee's too — it is still the stranger there.
    expect(fake.accessRights.users.every((user) => user.name.startsWith('Stranger'))).toBe(true);
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId } })).toBe(0);
    expect(await e2e.prisma.deviceEventCursor.count({ where: { deviceId } })).toBe(0);
  });

  it('без devices.manage проверить и принять нельзя', async () => {
    const viewer = await e2e.operator(['devices.view']);
    expect((await viewer.post(`/devices/${deviceId}/adoption/inspect`, {})).status).toBe(403);
    expect((await viewer.post(`/devices/${deviceId}/adoption`, { mode: 'clear', expected: { persons: 2, own: 0, ownElsewhere: 0, strangers: 2 }, serialNumber: SERIAL })).status).toBe(403);
    expect(strangers()).toEqual(['1', 'A77']);
  });

  it('проверка показывает, сколько людей на терминале, и ничего на нём не меняет', async () => {
    const res = await inspect();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ persons: 2, own: 0, ownElsewhere: 0, strangers: 2, serialNumber: SERIAL, retired: null });
    expect(strangers()).toEqual(['1', 'A77']);
    expect(fake.accessRights.plansCleared).toBe(0);
  });

  it('на терминале уже не те люди, что видел оператор, — отказ, терминал не тронут', async () => {
    // Someone added a person on the terminal after the operator looked.
    fake.accessRights.addUser('B5');

    const res = await adopt({ expectedPersons: 2, serialNumber: SERIAL });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.adoptionStale');
    expect(res.body.params).toMatchObject({ persons: 3, deviceId });
    expect(strangers()).toEqual(['1', 'A77', 'B5']);
    expect((await device()).adoptionState).toBe('new');
    expect(fake.accessRights.plansCleared).toBe(0);
  });

  it('по адресу отвечает не тот терминал, что проверял оператор, — отказ', async () => {
    const res = await adopt({ expectedPersons: 3, serialNumber: 'DS-SOMEONE-ELSE' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.adoptionStale');
    expect(strangers()).toHaveLength(3);
  });

  it('сохранённая модель не поддерживается (шаг 230) — отказ до обращения к терминалу', async () => {
    // What the terminal reported at the connect — another model than the catalog's.
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { model: 'DS-K1T671M' } });
    fake.clearJournal();
    try {
      const inspected = await inspect();
      const res = await adopt({ expectedPersons: 3, serialNumber: SERIAL });

      expect(inspected.body).toMatchObject({ code: 'device.modelNotSupported' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('device.modelNotSupported');
      expect(res.body.params).toMatchObject({ deviceId, model: 'DS-K1T671M' });
      expect(fake.journal).toHaveLength(0);
      expect((await device()).adoptionState).toBe('new');
      expect(strangers()).toHaveLength(3);
    } finally {
      await e2e.prisma.device.update({ where: { id: deviceId }, data: { model: 'F-KD-3323PMC' } });
    }
  });

  it('принятие: чужие удалены, планы очищены, в журнале «очищено», «удалено 3», «принято»; дальше — полная заливка и приём проходов', async () => {
    const res = await adopt({ expectedPersons: 3, serialNumber: SERIAL });

    expect(res.status).toBe(200);
    expect(res.body.adoptionState).toBe('adopted');
    expect(strangers()).toEqual([]);
    expect(fake.accessRights.cardHolder('5550001')).toBeUndefined();
    expect(fake.accessRights.plansCleared).toBe(1);
    expect(await journal('device.cleared')).toHaveLength(1);
    const removed = await journal('device.foreignPersonsRemoved');
    expect(removed).toHaveLength(1);
    expect(removed[0]!.summary).toContain('3');
    expect(await journal('device.adopted')).toHaveLength(1);
    expect((await device()).serialNumber).toBe(SERIAL);

    await tick();
    await settled();

    // Scenario 10: exactly the employees of the groups the device is in.
    expect(strangers()).toEqual([String(employee.terminalNo)]);
    expect(await e2e.prisma.deviceEventCursor.count({ where: { deviceId } })).toBe(1);
  });

  it('принять ещё раз нельзя — терминал не очищается повторно', async () => {
    const res = await adopt({ expectedPersons: 1, serialNumber: SERIAL });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.alreadyAdopted');
    expect(strangers()).toEqual([String(employee.terminalNo)]);
    expect(fake.accessRights.plansCleared).toBe(1);
  });

  it('замена: карантин, принять до подтверждения нельзя; подтвердили — принятие очищает терминал и заливает заново', async () => {
    // The new terminal at the same address; our employee's number is there
    // by accident — the other terminal's person, not ours.
    fake.setIdentity({ serialNumber: REPLACEMENT_SERIAL });
    e2e.get(DeviceConnections).poke(deviceId);
    await tick();
    expect((await device()).adoptionState).toBe('replaced');

    const early = await adopt({ expectedPersons: 1, serialNumber: REPLACEMENT_SERIAL });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('device.quarantined');
    expect((await inspect()).body).toMatchObject({ code: 'device.quarantined' });

    expect((await manager.post(`/devices/${deviceId}/confirm-replacement`, {})).status).toBe(200);
    await tick();
    expect((await e2e.get(DeviceConnections).status(deviceId)).state).toBe('online');
    // What the sync believed written was the old terminal's — still recorded
    // until adoption, which is what forgets it.
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId } })).toBe(1);

    fake.accessRights.addUser('C9');
    const seen = await inspect();
    // Our employee by number and name — «own» to the inspection; «Очистить» takes it off all the same.
    expect(seen.body).toEqual({ persons: 2, own: 1, ownElsewhere: 0, strangers: 1, serialNumber: REPLACEMENT_SERIAL, retired: null });
    const adopted = await adopt({ expectedPersons: 2, serialNumber: REPLACEMENT_SERIAL, own: 1 });
    expect(adopted.status).toBe(200);
    expect(adopted.body.serialNumber).toBe(REPLACEMENT_SERIAL);
    expect(strangers()).toEqual([]);
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId } })).toBe(0);
    expect(await e2e.prisma.deviceTemplate.count({ where: { deviceId } })).toBe(0);

    await tick();
    await settled();

    // Scenario 20: uploaded again — without adoption forgetting the old
    // terminal, the sync would take the employee for written and send nothing.
    expect(strangers()).toEqual([String(employee.terminalNo)]);
    expect(fake.accessRights.user(String(employee.terminalNo))).toMatchObject({ name: 'Свой Иван' });
    // The quarantine opened the new epoch; adoption keeps it.
    expect((await e2e.prisma.deviceEventCursor.findUniqueOrThrow({ where: { deviceId } })).epoch).toBeGreaterThan(1);
  });

  it('удаление: на терминале остаётся сотрудник — отказ с подтверждением; убрали из группы — сверка стёрла, удаляется без вопросов', async () => {
    // Out of the group first, or the device may not be deleted at all.
    const keep = await manager.put(`/access-groups/${accessGroupId}`, { name: 'Основная', items: [] });
    expect(keep.status).toBe(200);

    // The sync has not run yet: the system still believes one person there.
    const refused = await manager.delete<ErrorResponse>(`/devices/${deviceId}`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'device.notCleared', confirmable: true, params: { count: 1, deviceId } });
    expect(await e2e.prisma.device.count({ where: { id: deviceId } })).toBe(1);

    await tick();
    await settled();
    expect(strangers()).toEqual([]);

    expect((await manager.delete(`/devices/${deviceId}`)).status).toBe(204);
    expect(await e2e.prisma.device.count({ where: { id: deviceId } })).toBe(0);
  });
});

/**
 * «Удалить, не очищая» — отдельным устройством: терминал недоступен, сверка
 * снять людей не может, оператор подтверждает удаление.
 */
describe('Удаление устройства, терминал которого не очищен (e2e)', () => {
  let e2e: E2eApp;

  beforeAll(async () => {
    e2e = await createE2eApp('device-adoption-delete');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('отказ «на терминале остаются люди», повтор с notCleared=true удаляет', async () => {
    const manager = await e2e.operator(['devices.manage', 'devices.view']);
    const created = await manager.post<DeviceItem>('/devices', { name: 'Сгоревшая проходная' });
    const deviceId = created.body.id;
    const department = await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } });
    // The next free slot: the app may have made groups of its own.
    const { _max } = await e2e.prisma.accessGroup.aggregate({ _max: { slot: true } });
    const group = await e2e.prisma.accessGroup.create({ data: { name: 'Без устройства', slot: (_max.slot ?? 0) + 1 } });
    const persona = await e2e.prisma.persona.create({
      data: { lastName: 'Иванов', firstName: 'Иван', searchName: 'иванов иван', departmentId: department.id, accessGroupId: group.id },
    });
    await e2e.prisma.devicePersona.create({ data: { deviceId, personaId: persona.id, appliedUserHash: 'hash' } });

    const refused = await manager.delete<ErrorResponse>(`/devices/${deviceId}`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('Сгоревшая проходная');

    const bad = await manager.delete<ErrorResponse>(`/devices/${deviceId}?notCleared=yes`);
    expect(bad.status).toBe(400);

    expect((await manager.delete(`/devices/${deviceId}?notCleared=true`)).status).toBe(204);
    expect(await e2e.prisma.device.count({ where: { id: deviceId } })).toBe(0);
    expect(await e2e.prisma.event.count({ where: { type: 'device.deleted', deviceNameSnapshot: 'Сгоревшая проходная' } })).toBe(1);
  });
});
