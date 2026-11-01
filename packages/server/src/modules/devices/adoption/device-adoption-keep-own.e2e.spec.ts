import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceAdoptionInspection, DeviceItem, ErrorResponse, SaveDeviceConnectionDto } from '@reflex/shared';
import { grantDeviceAccess } from '../../../testing/access-grants';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeAcsEventInput, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { terminalEventsOf } from '../../../testing/terminal-events';
import { buildJpeg } from '../../../testing/test-images';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../events/device-events';
import { TERMINAL_FACE_DERIVER, type TerminalFaceDeriver } from '../faces/terminal-face-deriver';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { SyncTrigger } from '../sync/sync-trigger';

const MINUTE = 60_000;
const SERIAL = 'DS-KEEP-0221';
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };

/**
 * Step 221: adoption «Оставить сотрудников системы» and a terminal the system
 * knew, against the fake terminal (ADR-0044, п. 11–15). One terminal for the
 * file, the tests go in order: found with our people and strangers on it,
 * adopted keeping ours, deleted and added again — its passages caught up.
 */
describe('Принятие «Оставить сотрудников системы» (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let photoDir: string;
  let deviceId: string;
  let scheduleId: string;
  let ownGroupId: string;
  let otherGroupId: string;
  let own: { id: string; terminalNo: number };
  let renamed: { id: string; terminalNo: number };
  let elsewhere: { id: string; terminalNo: number };
  let deleted: { id: string; terminalNo: number };
  const face = buildJpeg(480, 640, { seed: 221 });
  let counter = 0;

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };
  const copyingDeriver: TerminalFaceDeriver = {
    available: true,
    derive: async (input, output) => {
      await copyFile(input, output);
      return 'ok';
    },
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    photoDir = await mkdtemp(join(tmpdir(), 'reflex-keep-own-'));
    e2e = await createE2eApp('device-adoption-keep-own', {
      config: { photoStorageDir: photoDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          // Polls far away: the tests read the log themselves (fetchOnce).
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 })
          .overrideProvider(TERMINAL_FACE_DERIVER)
          .useValue(copyingDeriver),
    });
    manager = await e2e.operator([
      'devices.manage',
      'devices.view',
      'accessGroups.manage',
      'accessGroups.view',
      'personas.view',
      'personas.create',
      'personas.update',
    ]);

    deviceId = await connectedDevice('Склад');
    const departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;
    // The next free slots: the app may have made groups of its own.
    const { _max } = await e2e.prisma.accessGroup.aggregate({ _max: { slot: true } });
    ownGroupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Склад', slot: (_max.slot ?? 0) + 1 } })).id;
    otherGroupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Офис', slot: (_max.slot ?? 0) + 2 } })).id;
    await grantDeviceAccess(e2e.prisma, { accessGroupId: ownGroupId, deviceId, scheduleId });

    const persona = async (lastName: string, accessGroupId: string) => {
      const res = await manager.post<{ id: string }>('/personas', {
        lastName,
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
      const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: res.body.id } });
      return { id: row.id, terminalNo: row.terminalNo };
    };
    own = await persona('Свой', ownGroupId);
    renamed = await persona('Переименованный', ownGroupId);
    elsewhere = await persona('Офисный', otherGroupId);
    deleted = await persona('Уволенный', ownGroupId);
    await e2e.prisma.persona.update({ where: { id: deleted.id }, data: { deletedAt: new Date() } });
    const upload = await manager.raw(`/personas/${own.id}/photo`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: face,
    });
    expect(upload.status).toBe(200);
    await e2e.prisma.personaCard.create({ data: { personaId: own.id, slot: 1, number: '5550221' } });

    // The terminal as the system left it before it was deleted — and somebody's own people.
    fake.accessRights.addUser(String(own.terminalNo), { name: 'Свой Иван' });
    fake.accessRights.addCard(String(own.terminalNo), '5550221');
    fake.accessRights.addFace(String(own.terminalNo), face);
    fake.accessRights.addUser(String(renamed.terminalNo), { name: 'Чужой Человек' });
    fake.accessRights.addUser(String(elsewhere.terminalNo), { name: 'Офисный Иван' });
    fake.accessRights.addUser(String(deleted.terminalNo), { name: 'Уволенный Иван' });
    fake.accessRights.addUser('A77');
  }, 60_000);

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
    if (photoDir) await rm(photoDir, { recursive: true, force: true });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  const settled = () => e2e.get(SyncTrigger).whenIdle();

  async function connectedDevice(name: string): Promise<string> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await manager.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
    await tick();
    expect((await e2e.get(DeviceConnections).status(created.body.id)).state).toBe('online');
    return created.body.id;
  }

  const inspect = (id = deviceId) => manager.post<DeviceAdoptionInspection>(`/devices/${id}/adoption/inspect`, {});
  const adopt = (seen: DeviceAdoptionInspection, mode: 'keepOwn' | 'clear', id = deviceId) =>
    manager.post<DeviceItem & ErrorResponse>(`/devices/${id}/adoption`, {
      mode,
      expected: { persons: seen.persons, own: seen.own, ownElsewhere: seen.ownElsewhere, strangers: seen.strangers },
      serialNumber: seen.serialNumber,
    });
  const onTerminal = () => fake.accessRights.users.map((user) => user.employeeNo).sort();
  const journal = (id: string, type: string) => e2e.prisma.event.findMany({ where: { deviceId: id, type } });
  const serials = async (id: string) => (await terminalEventsOf(e2e.prisma, id)).map((row) => Number(row.serialNo));
  const remove = (id: string) => manager.delete(`/devices/${id}?notCleared=true&detachAccessGroups=true`);

  it('проверка делит людей на своих, «наших, но не сюда» и чужих и ничего не меняет', async () => {
    const res = await inspect();

    expect(res.status).toBe(200);
    // Own: number and name. Renamed on the terminal and «A77» — strangers; the
    // office one and the deleted one — ours, but not for this door.
    expect(res.body).toEqual({ persons: 5, own: 1, ownElsewhere: 2, strangers: 2, serialNumber: SERIAL, retired: null });
    expect(onTerminal()).toHaveLength(5);
    expect(fake.accessRights.plansCleared).toBe(0);
  });

  it('оператор сменил группу между проверкой и принятием — device.adoptionStale, на терминале ничего не удалено', async () => {
    const seen = (await inspect()).body;
    await e2e.prisma.persona.update({ where: { id: own.id }, data: { accessGroupId: otherGroupId } });
    try {
      const res = await adopt(seen, 'keepOwn');

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('device.adoptionStale');
      expect(onTerminal()).toHaveLength(5);
      expect(fake.accessRights.plansCleared).toBe(0);
    } finally {
      await e2e.prisma.persona.update({ where: { id: own.id }, data: { accessGroupId: ownGroupId } });
    }
  });

  it('«Оставить» без своих на терминале — 400 с полем mode, терминал не тронут', async () => {
    await e2e.prisma.persona.update({ where: { id: own.id }, data: { accessGroupId: otherGroupId } });
    try {
      const seen = (await inspect()).body;
      expect(seen.own).toBe(0);
      const res = await adopt(seen, 'keepOwn');

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('device.adoptionNothingToKeep');
      expect(res.body.fieldErrors?.mode).toContain('Склад');
      expect(onTerminal()).toHaveLength(5);
      expect(fake.accessRights.plansCleared).toBe(0);
    } finally {
      await e2e.prisma.persona.update({ where: { id: own.id }, data: { accessGroupId: ownGroupId } });
    }
  });

  it('«Оставить»: свои остаются с картой и лицом, остальные удалены, планы стёрты, журнал; раунд пишет шаблоны и UserInfo раньше лиц', async () => {
    const seen = (await inspect()).body;
    fake.clearJournal();
    const res = await adopt(seen, 'keepOwn');

    expect(res.status).toBe(200);
    expect(res.body.adoptionState).toBe('adopted');
    const ownNo = String(own.terminalNo);
    expect(onTerminal()).toEqual([ownNo]);
    expect(fake.accessRights.cardHolder('5550221')).toBe(ownNo);
    expect(fake.accessRights.faceOf(ownNo)).toEqual(face);
    expect(fake.accessRights.plansCleared).toBe(1);
    // Not the full wipe: no `mode: all`.
    expect(fake.journal.some((r) => r.path === '/ISAPI/AccessControl/UserInfoDetail/Delete')).toBe(false);

    expect(await journal(deviceId, 'device.cleared')).toHaveLength(0);
    expect(await journal(deviceId, 'device.adopted')).toHaveLength(0);
    const removed = await journal(deviceId, 'device.foreignPersonsRemoved');
    expect(removed.map((row) => row.summary)).toEqual([expect.stringContaining('2')]);
    const kept = await journal(deviceId, 'device.adoptedKeepingOwn');
    expect(kept).toHaveLength(1);
    expect(kept[0]!.summary).toBe('Принято устройство Склад: оставлены сотрудники системы — 1');

    fake.clearJournal();
    await tick();
    await settled();

    // The full round: our own on its template, the renamed one written anew.
    expect(onTerminal()).toEqual([ownNo, String(renamed.terminalNo)].sort());
    const templateNo = (await e2e.prisma.deviceTemplate.findFirstOrThrow({ where: { deviceId, accessGroupId: ownGroupId } })).templateNo;
    expect(fake.accessRights.user(ownNo)).toMatchObject({ name: 'Свой Иван', RightPlan: [{ doorNo: 1, planTemplateNo: String(templateNo) }] });
    expect(fake.accessRights.template(templateNo)).toMatchObject({ enable: true, weekPlanNo: templateNo });
    expect(fake.accessRights.cardHolder('5550221')).toBe(ownNo);
    expect(fake.accessRights.faceOf(ownNo)).toEqual(face);

    const writes = fake.journal.filter((r) => r.auth === 'ok').map((r) => r.path);
    const lastOf = (prefix: string) => writes.findLastIndex((path) => path.startsWith(prefix));
    const firstFace = writes.findIndex((path) => path.startsWith('/ISAPI/Intelligent/FDLib/FDSetUp'));
    expect(firstFace).toBeGreaterThan(-1);
    expect(lastOf('/ISAPI/AccessControl/UserRightPlanTemplate/')).toBeLessThan(firstFace);
    expect(lastOf('/ISAPI/AccessControl/UserInfo/SetUp')).toBeLessThan(firstFace);
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId, appliedTemplateNo: null } })).toBe(0);
  });

  it('удалённый и добавленный снова терминал догоняет проходы', async () => {
    // Passages under the first device.
    await e2e.get(DeviceEvents).fetchOnce(deviceId);
    fake.addEvents(PASS, PASS);
    await e2e.get(DeviceEvents).fetchOnce(deviceId);
    const before = await serials(deviceId);
    expect(before).toHaveLength(2);

    expect((await remove(deviceId)).status).toBe(204);
    const retirement = await e2e.prisma.deviceRetirement.findFirstOrThrow({ where: { deviceId } });
    expect(retirement).toMatchObject({ name: 'Склад', serialNumber: SERIAL, lastSerialNo: BigInt(before.at(-1)!) });

    // Passages while the terminal is out of the system.
    const away = fake.addEvents(PASS, PASS, PASS);

    const again = await connectedDevice('Склад снова');
    await grantDeviceAccess(e2e.prisma, { accessGroupId: ownGroupId, deviceId: again, scheduleId });
    const seen = await inspect(again);
    expect(seen.body).toMatchObject({ own: 2, strangers: 0, retired: { name: 'Склад', deletedAt: retirement.deletedAt.toISOString() } });
    expect((await adopt(seen.body, 'keepOwn', again)).status).toBe(200);
    expect(await e2e.prisma.deviceEventCursor.findUniqueOrThrow({ where: { deviceId: again } })).toMatchObject({
      epoch: 1,
      lastSerialNo: BigInt(before.at(-1)!),
    });

    await tick();
    await e2e.get(DeviceEvents).fetchOnce(again);
    // Exactly the passages of the time away, under the new device; the old ones stay under the old.
    expect(await serials(again)).toEqual(away);
    expect(await serials(deviceId)).toEqual(before);
    deviceId = again;
    await settled();
  });

  it('то же с «Очистить терминал» — проходы за время отсутствия не загружаются', async () => {
    expect((await remove(deviceId)).status).toBe(204);
    fake.addEvents(PASS);

    const cleared = await connectedDevice('Склад с чистого листа');
    await grantDeviceAccess(e2e.prisma, { accessGroupId: ownGroupId, deviceId: cleared, scheduleId });
    const seen = await inspect(cleared);
    expect((await adopt(seen.body, 'clear', cleared)).status).toBe(200);

    await tick();
    await e2e.get(DeviceEvents).fetchOnce(cleared);
    expect(await serials(cleared)).toEqual([]);
    expect((await e2e.prisma.deviceEventCursor.findUniqueOrThrow({ where: { deviceId: cleared } })).lastSerialNo).toBe(
      BigInt(fake.events.at(-1)!.serialNo),
    );
    deviceId = cleared;
    await settled();
  });

  it('журнал терминала сброшен, пока его не было, — «Оставить» начинает новую эпоху и читает журнал с начала', async () => {
    expect((await remove(deviceId)).status).toBe(204);
    fake.clearEventLog();
    const fresh = fake.addEvents(PASS, PASS);

    const back = await connectedDevice('Склад после сброса');
    await grantDeviceAccess(e2e.prisma, { accessGroupId: ownGroupId, deviceId: back, scheduleId });
    const seen = await inspect(back);
    expect(seen.body.own).toBeGreaterThan(0);
    expect(seen.body.retired?.name).toBe('Склад с чистого листа');
    expect((await adopt(seen.body, 'keepOwn', back)).status).toBe(200);

    await tick();
    await e2e.get(DeviceEvents).fetchOnce(back);
    expect((await e2e.prisma.deviceEventCursor.findUniqueOrThrow({ where: { deviceId: back } })).epoch).toBe(2);
    expect(await serials(back)).toEqual(fresh);
    expect(await journal(back, 'device.eventLogReset')).toHaveLength(1);
  });
});
