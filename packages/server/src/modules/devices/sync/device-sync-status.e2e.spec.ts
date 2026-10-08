import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceItem, DeviceSyncOverview, PersonaDeviceSync, SaveDeviceConnectionDto } from '@reflex/shared';
import { zonesPayload } from '../../../testing/access-grants';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { buildJpeg } from '../../../testing/test-images';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceEvents } from '../events/device-events';
import { TERMINAL_FACE_DERIVER, type TerminalFaceDeriver } from '../faces/terminal-face-deriver';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { SyncTrigger } from './sync-trigger';

const MINUTE = 60_000;
const USER_SET_UP = '/ISAPI/AccessControl/UserInfo/SetUp';

/**
 * Step 118: the sync status of a device and of an employee on the devices,
 * «Синхронизировать» and «Перезалить всё», against the fake terminal.
 *
 * «Waiting» is made deterministic by switching the device off: a disabled
 * device gets no rounds, while its queue is counted from the database all the
 * same — then it is switched on and the connection round works it through.
 */
describe('Статус синхронизации (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let operator: E2eClient;
  let deviceId: string;
  let departmentId: string;
  let scheduleId: string;
  let groupId: string;
  let photoDir: string;
  let counter = 0;
  const copyingDeriver: TerminalFaceDeriver = {
    available: true,
    derive: async (input, output) => {
      await copyFile(input, output);
      return 'ok';
    },
  };

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-STATUS-0118' } });
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    photoDir = await mkdtemp(join(tmpdir(), 'reflex-sync-status-photos-'));
    e2e = await createE2eApp('device-sync-status', {
      config: { photoStorageDir: photoDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(TERMINAL_FACE_DERIVER)
          .useValue(copyingDeriver),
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

    const created = await operator.post<DeviceItem>('/devices', { name: 'Проходная статуса' });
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

    const group = await operator.post<{ id: string }>('/access-groups', { name: 'Группа статуса', zones: await zonesPayload(e2e.prisma, [{ deviceId, scheduleId }]) });
    expect(group.status).toBe(201);
    groupId = group.body.id;
    await settled();
  });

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

  async function setEnabled(enabled: boolean): Promise<void> {
    expect((await operator.put(`/devices/${deviceId}/enabled`, { enabled })).status).toBe(200);
    // Switched on: the first tick connects, the second hands the device to the sync.
    await tick();
    await tick();
    await settled();
  }

  async function createPersona(lastName: string): Promise<{ id: string; terminalNo: number }> {
    counter += 1;
    const res = await operator.post<{ id: string }>('/personas', {
      lastName: `${lastName}${'абвгдежзиклмн'[counter]}`,
      firstName: 'Иван',
      middleName: '',
      personnelNumber: '',
      departmentId,
      accessGroupId: groupId,
      phone: '',
      note: '',
      validFrom: null,
      validUntil: null,
    });
    expect(res.status).toBe(201);
    const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: res.body.id } });
    return { id: row.id, terminalNo: row.terminalNo };
  }

  async function overview(): Promise<DeviceSyncOverview> {
    const res = await operator.get<DeviceSyncOverview>(`/devices/${deviceId}/sync`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function personaOn(personaId: string): Promise<PersonaDeviceSync | undefined> {
    const res = await operator.get<PersonaDeviceSync[]>(`/personas/${personaId}/devices`);
    expect(res.status).toBe(200);
    return res.body.find((item) => item.deviceId === deviceId);
  }

  const setUps = () => fake.journal.filter((record) => record.method === 'PUT' && record.path.startsWith(USER_SET_UP)).length;

  it('права: статус — devices.view, кнопки — devices.manage, устройства сотрудника — оба права', async () => {
    const personnel = await e2e.operator(['personas.view']);
    const viewer = await e2e.operator(['devices.view', 'personas.view']);
    const persona = await createPersona('Правов');
    await settled();

    expect((await personnel.get(`/devices/${deviceId}/sync`)).status).toBe(403);
    expect((await personnel.get(`/personas/${persona.id}/devices`)).status).toBe(403);
    expect((await viewer.get(`/devices/${deviceId}/sync`)).status).toBe(200);
    expect((await viewer.get(`/personas/${persona.id}/devices`)).status).toBe(200);
    expect((await viewer.post(`/devices/${deviceId}/sync`)).status).toBe(403);
    expect((await viewer.post(`/devices/${deviceId}/full-resync`)).status).toBe(403);
  });

  it('новый сотрудник на выключенном устройстве — в очереди «добавить», в карточке «ожидает»; включили — записан, очередь пуста', async () => {
    await settled();
    await setEnabled(false);
    const persona = await createPersona('Ожидалов');

    const waiting = await overview();
    expect(waiting.queue).toMatchObject({ additions: 1, changes: 0, deletes: 0, cards: 1, waiting: 0 });
    expect(waiting.running).toBe(false);
    expect(await personaOn(persona.id)).toMatchObject({ state: 'pending', pending: 'add', error: null });

    // Выключенное устройство кнопкой не синхронизировать — понятный отказ.
    const refused = await operator.post(`/devices/${deviceId}/sync`);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'device.disabled' });

    await setEnabled(true);
    const done = await overview();
    expect(done.queue).toEqual({ deletes: 0, templates: 0, changes: 0, additions: 0, cards: 0, faces: 0, retire: 0, waiting: 0 });
    expect(done.lastRoundAt).not.toBeNull();
    expect(done.deep).toBeNull();
    expect(await personaOn(persona.id)).toMatchObject({ state: 'synced', pending: null });
    expect(fake.accessRights.user(String(persona.terminalNo))).toBeDefined();
  });

  it('отказ терминала — в списке ошибок устройства со ссылкой на сотрудника и в его карточке', async () => {
    const persona = await createPersona('Безлицев');
    await settled();
    const noFace = buildJpeg(480, 640, { seed: 118 });
    // Неясный отказ: фото остаётся с пометкой, ошибка — у сотрудника (явный удалил бы фото, ADR-0019, п. 71).
    fake.accessRights.markRefusedUnclearly(noFace);
    const uploaded = await operator.raw(`/personas/${persona.id}/photo`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: noFace,
    });
    expect(uploaded.status).toBe(200);
    await settled();

    const status = await overview();
    expect(status.failuresTotal).toBe(1);
    expect(status.failures).toEqual([
      expect.objectContaining({
        personaId: persona.id,
        fio: expect.stringMatching(/^Безлицев. Иван$/),
        deleted: false,
        errorClass: 'data',
        error: { code: 'device.faceRejected', message: expect.any(String) },
      }),
    ]);
    // Тот же вход терминал отклонит так же — сотрудник ждёт изменения данных, а не в фазах.
    expect(status.queue).toMatchObject({ waiting: 1, faces: 0, additions: 0 });

    const card = await personaOn(persona.id);
    expect(card).toMatchObject({ state: 'failed', error: { code: 'device.faceRejected' } });
    expect(card!.error!.message).toBe(status.failures[0]!.error.message);
  });

  it('«Перезалить всё»: запись журнала, всё записанное — в очереди на перезапись, липкие ошибки сняты; раунды переписывают', async () => {
    await settled();
    const written = await e2e.prisma.devicePersona.count({ where: { deviceId, appliedUserHash: { not: null } } });
    expect(written).toBeGreaterThan(0);
    await setEnabled(false);

    const res = await operator.post(`/devices/${deviceId}/full-resync`);
    expect(res.status).toBe(202);
    const journal = await e2e.prisma.event.findMany({ where: { type: 'device.fullResyncRequested', deviceId } });
    expect(journal).toHaveLength(1);

    const marked = await overview();
    expect(marked.failuresTotal).toBe(0);
    // Каждый записанный — изменение (карты снимаются и пишутся заново), шаблон группы — записать снова.
    expect(marked.queue).toMatchObject({ changes: written, cards: written, additions: 0, templates: 1, waiting: 0 });
    // Сотрудник без лица из прошлого теста: ошибки нет — фото пойдёт на терминал снова.
    expect(marked.queue!.faces).toBe(1);

    const before = setUps();
    await setEnabled(true);
    expect(setUps() - before).toBeGreaterThanOrEqual(written);
    const after = await overview();
    expect(after.queue).toMatchObject({ changes: 0, cards: 0, templates: 0, additions: 0 });
    // Терминал снова не нашёл лица — ошибка вернулась, и сотрудник снова ждёт изменения фото.
    expect(after.failuresTotal).toBe(1);
  });

  it('«Синхронизировать» — полный раунд сейчас; неприятое устройство — отказ у обеих кнопок', async () => {
    await settled();
    expect((await operator.post(`/devices/${deviceId}/sync`)).status).toBe(202);
    await settled();
    expect((await overview()).running).toBe(false);

    const other = await operator.post<DeviceItem>('/devices', { name: 'Не принятая' });
    expect(other.status).toBe(201);
    for (const path of ['sync', 'full-resync']) {
      const refused = await operator.post(`/devices/${other.body.id}/${path}`);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: 'device.notAdopted' });
    }
    const status = await operator.get<DeviceSyncOverview>(`/devices/${other.body.id}/sync`);
    expect(status.body.queue).toBeNull();
  });

  it('устройство группы, которое ещё не принято, в карточке сотрудника — «не синхронизируется»', async () => {
    const other = await operator.post<DeviceItem>('/devices', { name: 'Вторая проходная' });
    expect(other.status).toBe(201);
    const updated = await operator.put(`/access-groups/${groupId}`, {
      name: 'Группа статуса',
      zones: await zonesPayload(e2e.prisma, [
        { deviceId, scheduleId },
        { deviceId: other.body.id, scheduleId },
      ]),
    });
    expect(updated.status).toBe(200);
    const persona = await createPersona('Двойнов');
    await settled();

    const res = await operator.get<PersonaDeviceSync[]>(`/personas/${persona.id}/devices`);
    expect(res.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId, state: 'synced' }),
        { deviceId: other.body.id, deviceName: 'Вторая проходная', state: 'inactive', pending: null, error: null },
      ]),
    );
    expect(res.body).toHaveLength(2);
  });
});
