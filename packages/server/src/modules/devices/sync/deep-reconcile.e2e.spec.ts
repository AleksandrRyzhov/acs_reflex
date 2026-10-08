import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, SaveDeviceConnectionDto } from '@reflex/shared';
import { zonesPayload } from '../../../testing/access-grants';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEFAULT_SYNC_EXECUTOR_SETTINGS, DEVICE_SYNC_EXECUTOR_SETTINGS } from './sync-failures';
import { SyncTrigger } from './sync-trigger';

const MINUTE = 60_000;
const USER_SEARCH = '/ISAPI/AccessControl/UserInfo/Search';

/**
 * Step 117: the deep reconcile against the fake terminal — people put on it
 * past the system are deleted, people the system wrote and the terminal lost
 * are written again (stage2 plan, «Принятие устройства, чужие люди, замена»;
 * acceptance scenario 15). One device for the file.
 */
describe('Глубокая сверка (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let operator: E2eClient;
  let deviceId: string;
  let departmentId: string;
  let scheduleId: string;
  let groupId: string;
  let counter = 0;

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-DEEP-0117' } });
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    // The counter the connect reads is the terminal's real number of people.
    fake.route('GET', '/ISAPI/AccessControl/UserInfo/Count', () =>
      Response.json({ UserInfoCount: { userNumber: fake.accessRights.users.length, bindFaceUserNumber: 0, bindCardUserNumber: 0 } }),
    );
    e2e = await createE2eApp('deep-reconcile', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          // A deep reconcile that failed goes again after the device's longest pause — not a minute here.
          .overrideProvider(DEVICE_SYNC_EXECUTOR_SETTINGS)
          .useValue({ ...DEFAULT_SYNC_EXECUTOR_SETTINGS, backoffMaxMs: 200 }),
    });
    operator = await e2e.operator([
      'devices.manage',
      'devices.view',
      'accessGroups.manage',
      'accessGroups.view',
      'personas.view',
      'personas.create',
      'personas.update',
    ]);
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;

    const created = await operator.post<DeviceItem>('/devices', { name: 'Проходная сверки' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await operator.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await tick();
    // Adoption itself is step 116.
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await tick();
    await settled();

    const group = await operator.post<{ id: string }>('/access-groups', { name: 'Группа сверки', zones: await zonesPayload(e2e.prisma, [{ deviceId, scheduleId }]) });
    expect(group.status).toBe(201);
    groupId = group.body.id;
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

  async function createPersona(accessGroupId: string): Promise<{ id: string; employeeNo: string }> {
    counter += 1;
    const res = await operator.post<{ id: string }>('/personas', {
      lastName: `Сверкин${'абвгдежзик'[counter]}`,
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
    expect(res.status).toBe(201);
    await settled();
    const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: res.body.id } });
    return { id: row.id, employeeNo: String(row.terminalNo) };
  }

  const journal = (type: string) =>
    e2e.prisma.event.findMany({ where: { type, deviceId }, orderBy: { occurredAt: 'asc' } });

  async function deepReconcile(): Promise<void> {
    const res = await operator.post(`/devices/${deviceId}/deep-reconcile`);
    expect(res.status).toBe(202);
    await settled();
  }

  /** The line drops and comes back: the connect reads the counters again. */
  async function reconnect(): Promise<void> {
    e2e.get(DeviceConnections).poke(deviceId);
    fake.inject({ kind: 'busy' });
    await tick();
    fake.clearFaults();
    await tick();
    await tick();
    await settled();
  }

  it('человека добавили прямо на терминале — после глубокой сверки его нет, в журнале «удалено 1» (сценарий 15)', async () => {
    const ours = await createPersona(groupId);
    fake.accessRights.addUser('900001');
    fake.accessRights.addCard('900001', '7770001');
    const before = (await journal('device.foreignPersonsRemoved')).length;

    await deepReconcile();

    expect(fake.accessRights.user('900001')).toBeUndefined();
    expect(fake.accessRights.cardHolder('7770001')).toBeUndefined();
    expect(fake.accessRights.user(ours.employeeNo)).toBeDefined();
    const removed = await journal('device.foreignPersonsRemoved');
    expect(removed).toHaveLength(before + 1);
    expect(removed.at(-1)!.summary).toBe('Устройство Проходная сверки: удалено людей, которых нет в системе — 1');
    // By the button — the operator's entry.
    expect(removed.at(-1)!.actorUserId).not.toBeNull();
  });

  it('человека стёрли на терминале в обход системы — строка применённого сбрасывается, он записан снова', async () => {
    const ours = await createPersona(groupId);
    fake.accessRights.removeUser(ours.employeeNo);
    const before = (await journal('device.foreignPersonsRemoved')).length;

    await deepReconcile();

    const user = fake.accessRights.user(ours.employeeNo);
    expect(user?.name).toContain('Сверкин');
    // Its template goes again too: whatever took the people may have taken the plans.
    const templateNo = (await e2e.prisma.deviceTemplate.findFirstOrThrow({ where: { deviceId, accessGroupId: groupId } })).templateNo;
    expect(user?.RightPlan).toEqual([{ doorNo: 1, planTemplateNo: String(templateNo) }]);
    expect(fake.accessRights.template(templateNo)?.enable).toBe(true);
    const row = await e2e.prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId: ours.id } } });
    expect(row.appliedUserHash).not.toBeNull();
    expect(await journal('device.foreignPersonsRemoved')).toHaveLength(before);
  });

  it('номер сотрудника системы без записи на этом устройстве — удаляется, но не считается «нет в системе»', async () => {
    // An employee of a group without this device: the system did not write
    // them here. On the terminal under their number — a write whose record was
    // lost, or a coincidence; either way not the system's record of this terminal.
    const noDevices = await operator.post<{ id: string }>('/access-groups', { name: 'Группа без проходной', items: [] });
    expect(noDevices.status).toBe(201);
    const elsewhere = await createPersona(noDevices.body.id);
    fake.accessRights.addUser(elsewhere.employeeNo);
    fake.accessRights.addUser('ABC42');
    const before = (await journal('device.foreignPersonsRemoved')).length;

    await deepReconcile();

    expect(fake.accessRights.user(elsewhere.employeeNo)).toBeUndefined();
    expect(fake.accessRights.user('ABC42')).toBeUndefined();
    const removed = await journal('device.foreignPersonsRemoved');
    expect(removed).toHaveLength(before + 1);
    expect(removed.at(-1)!.summary).toContain('— 1');
  });

  it('при переподключении: людей на терминале столько же, сколько записала система, — терминал не листается', async () => {
    await createPersona(groupId);
    fake.clearJournal();

    await reconnect();

    expect(fake.journal.filter((record) => record.path.startsWith(USER_SEARCH))).toHaveLength(0);
  });

  it('при переподключении: людей на терминале больше — глубокая сверка сама, без кнопки, от имени системы', async () => {
    const ours = await createPersona(groupId);
    fake.accessRights.addUser('900002');
    const before = (await journal('device.foreignPersonsRemoved')).length;

    await reconnect();

    expect(fake.accessRights.user('900002')).toBeUndefined();
    expect(fake.accessRights.user(ours.employeeNo)).toBeDefined();
    const removed = await journal('device.foreignPersonsRemoved');
    expect(removed).toHaveLength(before + 1);
    expect(removed.at(-1)!.actorUserId).toBeNull();
  });

  it('список с терминала не сошёлся — ничего не удалено и не сброшено; повтор после паузы доводит дело', async () => {
    const ours = await createPersona(groupId);
    fake.accessRights.removeUser(ours.employeeNo);
    fake.accessRights.addUser('900003');
    const search = fake.routeOf('POST', USER_SEARCH)!;
    // «More follows» with nothing on the page: the listing cannot be trusted.
    fake.route('POST', USER_SEARCH, () =>
      Response.json({ UserInfoSearch: { searchID: 'x', responseStatusStrg: 'MORE', numOfMatches: 0, totalMatches: 5 } }),
    );

    fake.clearJournal();
    expect((await operator.post(`/devices/${deviceId}/deep-reconcile`)).status).toBe(202);
    const deadline = Date.now() + 5_000;
    while (!fake.journal.some((record) => record.path.startsWith(USER_SEARCH)) && Date.now() < deadline) await Bun.sleep(10);
    await Bun.sleep(50);

    expect(fake.accessRights.user('900003')).toBeDefined();
    const row = await e2e.prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId: ours.id } } });
    expect(row.appliedUserHash).not.toBeNull();

    fake.route('POST', USER_SEARCH, search);
    await settled();

    expect(fake.accessRights.user('900003')).toBeUndefined();
    expect(fake.accessRights.user(ours.employeeNo)).toBeDefined();
  });

  it('всё сошлось — ничего не удаляется, записей в журнале нет', async () => {
    const people = fake.accessRights.users.length;
    const before = (await journal('device.foreignPersonsRemoved')).length;

    await deepReconcile();

    expect(fake.accessRights.users).toHaveLength(people);
    expect(await journal('device.foreignPersonsRemoved')).toHaveLength(before);
  });

  it('кнопка: без devices.manage — 403; непринятое устройство и неизвестный id — отказ', async () => {
    const viewer = await e2e.operator(['devices.view']);
    expect((await viewer.post(`/devices/${deviceId}/deep-reconcile`)).status).toBe(403);

    const other = await operator.post<DeviceItem>('/devices', { name: 'Непринятая проходная' });
    const refused = await operator.post<{ code: string }>(`/devices/${other.body.id}/deep-reconcile`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('device.notAdopted');

    const missing = await operator.post<{ code: string }>('/devices/00000000-0000-4000-8000-000000000000/deep-reconcile');
    expect(missing.status).toBe(404);
  });
});
