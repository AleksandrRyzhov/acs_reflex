import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { CapturedCard, DeviceCaptureSource, DeviceItem, SaveDeviceConnectionDto, UnknownCard } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { withEventKind } from '../../../testing/terminal-events';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { EventsPartitionService } from '../../events/events-partition.service';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, ISAPI_TRANSPORT_SETTINGS } from '../isapi/isapi-client';
import { DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceLanes } from '../runtime/device-lanes';
import { DEFAULT_DEVICE_CAPTURE_SETTINGS, DEVICE_CAPTURE_SETTINGS, DeviceCaptures, type DeviceCaptureSettings } from './device-captures';

const MINUTE = 60_000;
const FACE_PATH = '/ISAPI/AccessControl/CaptureFaceData';

/** A JPEG as far as the capture is concerned: SOI, some bytes, the short boundary inside — it must not split it. */
const FACE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('\r\n--MIME_boundary\r\n'), 1, 2, 3, 0xff, 0xd9]);

/**
 * Step 124: face and card capture by a terminal against the fake one (stage2
 * plan, «Снятие фото и карты терминалом»). One device for the file.
 */
describe('Снятие лица и карты терминалом (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let editor: E2eClient;
  let deviceId: string;

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  // Окна терминала — настоящие (их видит браузер), занятость — короткая.
  const captureSettings: DeviceCaptureSettings = {
    ...DEFAULT_DEVICE_CAPTURE_SETTINGS,
    holdMs: { face: 1_500, card: 1_500 },
    afterAnswerMs: { face: 300, card: 0 },
    waitBusyMs: 1_000,
    queueWaitMs: 400,
    cardWindowEndMinMs: 200,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-CAPTURE-0124' } });
    // Poll only: the stream is step 101's.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-capture', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_CAPTURE_SETTINGS)
          .useValue(captureSettings)
          // Nobody at the terminal must not cost the test 20 s.
          .overrideProvider(ISAPI_TRANSPORT_SETTINGS)
          .useValue({
            ...DEFAULT_ISAPI_TRANSPORT_SETTINGS,
            timeoutsMs: { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS.timeoutsMs, captureFace: 3_000, captureCard: 600 },
          }),
    });
    const manager = await e2e.operator(['devices.view', 'devices.manage']);
    editor = await e2e.operator(['personas.update']);

    const created = await manager.post<DeviceItem>('/devices', { name: 'Проходная снятия' });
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
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  const captureFace = (client: E2eClient = editor) => client.raw(`/devices/${deviceId}/capture/face`, { method: 'POST' });

  async function until(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('condition not met in time');
      await Bun.sleep(5);
    }
  }

  /** Терминал добежал окно брошенного снятия (holdMs) и свободен. */
  const terminalFree = (timeoutMs?: number) => until(() => !e2e.get(DeviceCaptures).isCapturing(deviceId), timeoutMs);

  it('список терминалов для снятия — под personas.update, с тем, что каждый умеет', async () => {
    const res = await editor.get<DeviceCaptureSource[]>('/devices/capture/sources');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: deviceId, name: 'Проходная снятия', face: true, card: true, windowSeconds: { face: 15, card: 16 } }]);
  });

  it('лицо: JPEG терминала байт в байт, не кэшируется, на сервере ничего не остаётся', async () => {
    fake.capturePresence = { face: FACE, card: null, afterMs: 50 };
    const res = await captureFace();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(FACE);
    // Снятие ничего не пишет: фото сохраняет обычная загрузка, если оператор решит.
    expect(await e2e.prisma.event.count({ where: { deviceId, type: { startsWith: 'persona.' } } })).toBe(0);
    // После ответа лица терминал ещё недолго занят (afterAnswerMs), потом метка снимается сама.
    await terminalFree(1_000);
  });

  it('лицо не появилось за окно терминала — device.captureTimeout', async () => {
    fake.capturePresence = { face: null, card: null, afterMs: 50 };
    const res = await captureFace();
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('device.captureTimeout');
  });

  it('карта: номер как его отдал терминал, с ведущими нулями', async () => {
    fake.capturePresence = { face: null, card: '0012345678', afterMs: 50 };
    const res = await editor.post<CapturedCard>(`/devices/${deviceId}/capture/card`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ cardNo: '0012345678' });
  });

  it('карту не приложили — окно терминала кончилось (404 deviceError) — device.captureTimeout', async () => {
    fake.capturePresence = { face: null, card: null, afterMs: 250 };
    const res = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/card`);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('device.captureTimeout');
  });

  it('404 deviceError у карты раньше окна — ошибка устройства, а не «не дождался»', async () => {
    fake.capturePresence = { face: null, card: null, afterMs: 0 };
    const res = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/card`);
    expect(res.body.code).not.toBe('device.captureTimeout');
    expect(res.body.code).toMatch(/^device\./);
  });

  it('одно снятие на терминал: второе, пока идёт первое, — device.captureInProgress', async () => {
    fake.capturePresence = { face: FACE, card: null, afterMs: 500 };
    fake.maxCapturesInFlight = fake.capturesInFlight;
    const held = fake.capturesInFlight;
    const first = captureFace();
    // Первое уже держит терминал: метка ставится до очереди.
    while (!e2e.get(DeviceCaptures).isCapturing(deviceId)) await Bun.sleep(5);
    const second = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/card`);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('device.captureInProgress');
    expect((await first).status).toBe(200);
    expect(fake.maxCapturesInFlight).toBe(held + 1);
  });

  it('лицо сразу после ответа терминала: сервер ждёт, пока терминал освободится, и снимает', async () => {
    await terminalFree();
    fake.capturePresence = { face: null, card: null, afterMs: 20 };
    expect((await captureFace()).status).toBe(422);
    // Терминал ещё ~3,5 с «занят» после своего ответа (В22): здесь afterAnswerMs = 300.
    expect(e2e.get(DeviceCaptures).isCapturing(deviceId)).toBe(true);
    fake.capturePresence = { face: FACE, card: null, afterMs: 20 };
    const started = Date.now();
    const res = await captureFace();
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
  });

  it('отмена: сервер обрывает запрос к терминалу и сразу освобождает очередь; повтор — device.captureBusy с секундами', async () => {
    await terminalFree();
    fake.capturePresence = { face: null, card: null, afterMs: 0, line: 'silent' };
    const abandonedBefore = fake.capturesAbandoned;
    const inFlight = fake.capturesInFlight;
    const cancel = new AbortController();
    const pending = editor.raw(`/devices/${deviceId}/capture/face`, { method: 'POST', signal: cancel.signal }).catch(() => null);
    await until(() => fake.capturesInFlight > inFlight);

    const cancelledAt = Date.now();
    cancel.abort();
    await pending;
    await until(() => fake.capturesAbandoned > abandonedBefore);
    const lane = e2e.get(DeviceLanes).laneOf(deviceId);
    await until(() => lane.idle);
    // Сразу, а не по таймауту снятия (3 с в этом файле).
    expect(Date.now() - cancelledAt).toBeLessThan(1_000);

    // Терминал отменить нельзя — он занят до конца окна: сервер говорит, сколько ждать.
    fake.capturePresence = { face: FACE, card: null, afterMs: 0 };
    const again = await editor.post<{ code: string; params: { seconds: number } }>(`/devices/${deviceId}/capture/card`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('device.captureBusy');
    expect(again.body.params.seconds).toBeGreaterThanOrEqual(1);
    expect(again.body.params.seconds).toBeLessThanOrEqual(2);
    // Сверка ждёт, пока терминал занят; потом — снова можно снимать.
    expect(e2e.get(DeviceCaptures).isCapturing(deviceId)).toBe(true);
    await terminalFree();
    expect((await captureFace()).status).toBe(200);
  });

  it('обрыв связи: терминал молчит — device.captureConnectionLost по таймауту, а не «не дождался»', async () => {
    await terminalFree();
    fake.capturePresence = { face: null, card: null, afterMs: 0, line: 'silent' };
    const started = Date.now();
    const res = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/card`);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('device.captureConnectionLost');
    // Таймаут карты здесь 600 мс.
    expect(Date.now() - started).toBeLessThan(2_000);
    fake.capturePresence = { face: null, card: null, afterMs: 0 };
  });

  it('терминал занят чужим снятием (deviceBusy) — device.captureBusy', async () => {
    await terminalFree();
    fake.capturePresence = { face: null, card: null, afterMs: 0, line: 'busy' };
    const face = await editor.post<{ code: string; params: { seconds: number } }>(`/devices/${deviceId}/capture/face`);
    expect(face.status).toBe(409);
    expect(face.body.code).toBe('device.captureBusy');
    expect(face.body.params.seconds).toBe(2);
    await terminalFree();
    const card = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/card`);
    expect(card.body.code).toBe('device.captureBusy');
    fake.capturePresence = { face: null, card: null, afterMs: 0 };
  });

  it('очередь к устройству занята дольше queueWaitMs — device.busy, снятие снято с очереди и на терминал не ушло', async () => {
    await terminalFree();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lane = e2e.get(DeviceLanes).laneOf(deviceId);
    const blocker = lane.run('revoke', () => gate);
    fake.clearJournal();
    const res = await editor.post<{ code: string }>(`/devices/${deviceId}/capture/face`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('device.busy');
    expect(lane.queued).toBe(0);
    release();
    await blocker;
    expect(fake.journal.filter((record) => record.path.startsWith(FACE_PATH))).toHaveLength(0);
    // Снятие не дошло до терминала — он свободен сразу.
    expect(e2e.get(DeviceCaptures).isCapturing(deviceId)).toBe(false);
  });

  it('лицо без personas.update — 403, на терминал ничего не уходит', async () => {
    const viewer = await e2e.operator(['personas.view', 'devices.view', 'devices.manage']);
    fake.clearJournal();
    expect((await captureFace(viewer)).status).toBe(403);
    expect((await viewer.get('/devices/capture/unknown-cards')).status).toBe(403);
    expect(fake.journal.filter((record) => record.path.startsWith(FACE_PATH))).toHaveLength(0);
  });

  it('карта и список терминалов — под personas.view (поиск по карте), без него — 403', async () => {
    const viewer = await e2e.operator(['personas.view']);
    expect((await viewer.get('/devices/capture/sources')).status).toBe(200);
    const nobody = await e2e.operator([]);
    expect((await nobody.get('/devices/capture/sources')).status).toBe(403);
    expect((await nobody.post(`/devices/${deviceId}/capture/card`)).status).toBe(403);
  });

  it('терминал не умеет снимать лицо (по capabilities) — device.notSupported, запроса нет', async () => {
    await e2e.prisma.deviceCapabilities.update({ where: { deviceId }, data: { supportsCaptureFace: false } });
    try {
      fake.clearJournal();
      const res = await captureFace();
      expect(res.status).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe('device.notSupported');
      expect(fake.journal.filter((record) => record.path.startsWith(FACE_PATH))).toHaveLength(0);
      const sources = await editor.get<DeviceCaptureSource[]>('/devices/capture/sources');
      expect(sources.body).toEqual([{ id: deviceId, name: 'Проходная снятия', face: false, card: true, windowSeconds: { face: 15, card: 16 } }]);
    } finally {
      await e2e.prisma.deviceCapabilities.update({ where: { deviceId }, data: { supportsCaptureFace: true } });
    }
  });

  it('выключенное устройство — device.disabled, в списке для снятия его нет', async () => {
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { enabled: false } });
    try {
      const res = await captureFace();
      expect(((await res.json()) as { code: string }).code).toBe('device.disabled');
      expect((await editor.get<DeviceCaptureSource[]>('/devices/capture/sources')).body).toEqual([]);
    } finally {
      await e2e.prisma.device.update({ where: { id: deviceId }, data: { enabled: true } });
    }
  });

  it('недавние неизвестные карты: отказы 0x5/0x09, по карте — последний, без выданных и старше суток', async () => {
    let serial = 1_000;
    const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * MINUTE);
    const row = (data: Partial<Prisma.EventCreateManyInput> & { occurredAt: Date }): Prisma.EventCreateManyInput =>
      withEventKind({
        deviceId,
        serialNo: BigInt((serial += 1)),
        deviceNameSnapshot: 'Проходная снятия',
        major: 5,
        minor: 0x09,
        receivedAt: data.occurredAt,
        ...data,
      });
    const rows = [
      row({ cardNo: '111', occurredAt: at(30) }),
      row({ cardNo: '111', occurredAt: at(5) }),
      row({ cardNo: '0222', occurredAt: at(10) }),
      // Выдана сотруднику — уже не «неизвестная».
      row({ cardNo: '333', occurredAt: at(1) }),
      // Старше суток.
      row({ cardNo: '444', occurredAt: at(25 * 60) }),
      // Другой отказ (0x5/0x4b — проход разрешён) и отказ без номера.
      row({ cardNo: '555', occurredAt: at(2), minor: 0x4b }),
      row({ cardNo: null, occurredAt: at(3) }),
    ];
    await e2e.get(EventsPartitionService).ensurePartitionsFor(rows.map((r) => r.occurredAt as Date));
    await e2e.prisma.event.createMany({ data: rows });

    const department = await e2e.prisma.department.create({ data: { name: 'Отдел снятия', parentId: null, depth: 0 } });
    const group = await e2e.prisma.accessGroup.create({ data: { name: 'Группа снятия', slot: 7 } });
    const persona = await e2e.prisma.persona.create({
      data: { lastName: 'Картов', firstName: 'Иван', middleName: '', searchName: 'картов иван', departmentId: department.id, accessGroupId: group.id },
    });
    await e2e.prisma.personaCard.create({ data: { personaId: persona.id, slot: 1, number: '333' } });

    const res = await editor.get<UnknownCard[]>('/devices/capture/unknown-cards');
    expect(res.status).toBe(200);
    expect(res.body.map((card) => card.cardNo)).toEqual(['111', '0222']);
    // По карте — последний отказ (5 минут назад, а не 30).
    expect(res.body[0]).toMatchObject({ cardNo: '111', deviceId, deviceName: 'Проходная снятия' });
    expect(Date.parse(res.body[0]!.occurredAt)).toBeGreaterThan(Date.now() - 6 * MINUTE);
  });
});
