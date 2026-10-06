import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceItem, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { terminalEventsOf } from '../../../testing/terminal-events';
import { startFakeIsapiDevice, type FakeAcsEventInput, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEFAULT_DEVICE_EVENT_STREAM_SETTINGS, DEVICE_EVENT_STREAM_SETTINGS, DeviceEventStreams } from './device-event-streams';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from './device-events';
import { DevicePassagePhotos } from './device-passage-photos';
import {
  DEFAULT_PASSAGE_PHOTO_SETTINGS,
  FREE_DISK_SPACE,
  PASSAGE_PHOTO_SETTINGS,
  PassagePhotoStorage,
  passagePhotoKeyOfRow,
  type PassagePhotoSettings,
} from './passage-photo-storage';

const MINUTE = 60_000;
const ACS_CFG = '/ISAPI/AccessControl/AcsCfg';

// 0x5/0x4b — проход по лицу, 0x5/0x4c — лицо не прошло проверку, 0x5/0x1 — проход по карте (кадра нет).
const FACE_PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrfaceOrPw' };
const FACE_DENIED: FakeAcsEventInput = { major: 5, minor: 0x4c, doorNo: 1, currentVerifyMode: 'cardOrfaceOrPw' };
const CARD_PASS: FakeAcsEventInput = { major: 5, minor: 0x1, doorNo: 1, cardNo: '0012345678' };

/** A JPEG as far as anyone here looks: the SOI marker and a tag. */
function jpeg(tag: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, tag, tag, tag, 0xff, 0xd9]);
}

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(10);
  }
}

/**
 * Passage photos (step 102; stage2 plan, «Кадры проходов»; ADR-0017): the
 * terminal's picture upload follows the device's switch, the pictures come in
 * the event stream after their events, with the switch on every one is kept, the
 * journal's rows find them, and they are given out only with
 * `journal.view`. One fake terminal for the file, heartbeats every 100 ms.
 */
describe('Кадры проходов (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let photosDir: string;
  let freeBytes = Number.MAX_SAFE_INTEGER;
  const photoSettings: PassagePhotoSettings = { ...DEFAULT_PASSAGE_PHOTO_SETTINGS, freeSpaceCheckMs: 0 };
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-passage-photos-'));
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-PHOTOS-0102' }, streamHeartbeatMs: 100 });
    e2e = await createE2eApp('device-passage-photos', {
      config: { passagePhotosDir: photosDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, signalDebounceMs: 20, lateLogRetryMs: [100, 200, 300] })
          .overrideProvider(DEVICE_EVENT_STREAM_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_STREAM_SETTINGS, backoffInitialMs: 0, backoffMaxMs: 0 })
          .overrideProvider(PASSAGE_PHOTO_SETTINGS)
          .useValue(photoSettings)
          .overrideProvider(FREE_DISK_SPACE)
          .useValue(async () => freeBytes),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
    await rm(photosDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    freeBytes = Number.MAX_SAFE_INTEGER;
    Object.assign(photoSettings, DEFAULT_PASSAGE_PHOTO_SETTINGS, { freeSpaceCheckMs: 0 });
    // Earlier tests' devices leave the runtime: their streams are cut.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
    await tick();
    await until(() => fake.subscriptions === 0);
    fake.setAcsConfig({ uploadVerificationPic: false, saveVerificationPic: false });
    fake.clearEventLog();
    fake.clearJournal();
  });

  const photos = () => e2e.get(DevicePassagePhotos);
  const storage = () => e2e.get(PassagePhotoStorage);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
    await photos().whenIdle();
  }

  let counter = 0;
  /** Connected and (unless said otherwise) adopted with its stream live; `photos` — chosen by the operator after that. */
  async function device(options: { adopted?: boolean; photos?: boolean } = {}): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Кадры ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection);
    expect(res.status).toBe(200);
    await tick();
    if (options.adopted ?? true) {
      await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
      await tick();
      await until(() => e2e.get(DeviceEventStreams).statusOf(created.body.id).state === 'live');
      await tick();
    }
    if (options.photos !== undefined) {
      const chosen = await manager.put<DeviceItem>(`/devices/${created.body.id}/passage-photos`, { enabled: options.photos });
      expect(chosen.status).toBe(200);
      await tick();
      return chosen.body;
    }
    return res.body;
  }

  const rows = (deviceId: string) => terminalEventsOf(e2e.prisma, deviceId);
  // The object itself, not `AcsCfg/capabilities` read on connect (step 121).
  const isAcsCfg = (path: string) => path.split('?')[0] === ACS_CFG;
  const acsCfgWrites = () => fake.journal.filter((r) => r.method === 'PUT' && isAcsCfg(r.path) && r.auth === 'ok');
  const acsCfgReads = () => fake.journal.filter((r) => r.method === 'GET' && isAcsCfg(r.path) && r.auth === 'ok');

  /** Rows of the device once there are `count`, with their photo files (or `null`). */
  async function rowsWithPhotos(deviceId: string, count: number) {
    await until(async () => (await rows(deviceId)).length === count);
    await e2e.get(DeviceEvents).whenIdle();
    return Promise.all((await rows(deviceId)).map(async (row) => ({ row, path: await storage().find(passagePhotoKeyOfRow(row)) })));
  }

  function photoUrl(row: { deviceId: string; serialNo: bigint; occurredAt: Date; deviceReportedAt: Date | null }): string {
    const key = passagePhotoKeyOfRow(row);
    return `/events/${key.deviceId}/${key.serialNo}/${Math.floor(key.deviceTime.getTime() / 1000)}/photo`;
  }

  describe('выгрузка кадров на терминале', () => {
    it('оператор не выбирал (по умолчанию) — выгрузку кадров сервер не трогает', async () => {
      const item = await device();
      expect(item.passagePhotos).toBeNull();
      await tick();

      // AcsCfg читает приведение параметров (постоянная проверка дублей лиц, ADR-0022), но не пишет:
      // на терминале она уже включена, а кадры оператор не выбирал.
      expect(acsCfgWrites()).toHaveLength(0);
      expect(fake.acsConfig.uploadVerificationPic).toBe(false);
    });

    it('оператор включил кадры — выгрузка и хранение кадров на терминале включаются, один раз', async () => {
      await device({ photos: true });

      expect(fake.acsConfig).toMatchObject({ uploadVerificationPic: true, saveVerificationPic: true });
      expect(acsCfgWrites()).toHaveLength(1);
      // Остальные поля — как были: объект записан целиком.
      expect(fake.acsConfig.faceDuplicateCheckEnabled).toBe(true);

      fake.clearJournal();
      await tick();
      await tick();
      expect(acsCfgReads()).toHaveLength(0);
      expect(acsCfgWrites()).toHaveLength(0);
    });

    it('оператор выключил кадры — галочки на терминале снимаются, кадров нет нигде', async () => {
      fake.setAcsConfig({ uploadVerificationPic: true, saveVerificationPic: true });
      const item = await device({ photos: false });

      expect(fake.acsConfig).toMatchObject({ uploadVerificationPic: false, saveVerificationPic: false });
      fake.addEvents({ ...FACE_PASS, picture: jpeg(1) });
      const [passed] = await rowsWithPhotos(item.id, 1);
      expect(passed!.path).toBeNull();
    });

    it('непринятое устройство: настройку терминала не трогаем, даже если кадры включены', async () => {
      await device({ adopted: false, photos: true });
      await tick();
      expect(acsCfgReads()).toHaveLength(0);
      expect(fake.acsConfig.uploadVerificationPic).toBe(false);
    });

    it('выгрузку выключили на самом терминале — раз в час сервер возвращает её по выбору оператора', async () => {
      await device({ photos: true });
      fake.setAcsConfig({ uploadVerificationPic: false });
      await tick();
      expect(fake.acsConfig.uploadVerificationPic).toBe(false);

      // An hour later, as the supervisor's tick would see it.
      const devices = await e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);
      photos().maintain(devices, Date.now() + 61 * MINUTE);
      await photos().whenIdle();
      expect(fake.acsConfig.uploadVerificationPic).toBe(true);
    });
  });

  describe('переключатель устройства', () => {
    it('PUT /devices/:id/passage-photos: devices.manage, журнал device.settingsChanged, повтор — без записи', async () => {
      const item = await device();
      const viewer = await e2e.operator(['devices.view']);
      expect((await viewer.put(`/devices/${item.id}/passage-photos`, { enabled: true })).status).toBe(403);
      expect((await manager.put(`/devices/${item.id}/passage-photos`, { enabled: 'denied' })).status).toBe(400);

      const changed = await manager.put<DeviceItem>(`/devices/${item.id}/passage-photos`, { enabled: true });
      expect(changed.status).toBe(200);
      expect(changed.body.passagePhotos).toBe(true);
      await manager.put(`/devices/${item.id}/passage-photos`, { enabled: true });
      expect(await e2e.prisma.event.count({ where: { deviceId: item.id, type: 'device.settingsChanged' } })).toBe(1);

      await manager.put(`/devices/${item.id}/passage-photos`, { enabled: false });
      // Назад к «не управляем» — тоже изменение настройки; повтор — без записи.
      const unmanaged = await manager.put<DeviceItem>(`/devices/${item.id}/passage-photos`, { enabled: null });
      expect(unmanaged.body.passagePhotos).toBeNull();
      await manager.put(`/devices/${item.id}/passage-photos`, { enabled: null });
      expect(await e2e.prisma.event.count({ where: { deviceId: item.id, type: 'device.settingsChanged' } })).toBe(3);
    });

    it('не управляем: выгрузку включили на самом терминале — кадры всё равно не храним и терминал не трогаем', async () => {
      const item = await device();
      fake.setAcsConfig({ uploadVerificationPic: true, saveVerificationPic: true });
      fake.addEvents({ ...FACE_PASS, picture: jpeg(7) });

      const [passed] = await rowsWithPhotos(item.id, 1);
      expect(passed!.path).toBeNull();
      expect(fake.acsConfig.uploadVerificationPic).toBe(true);
    });
  });

  describe('кадры из потока', () => {
    it('кадры включены: хранится кадр и прохода, и отказа; строки журнала — как всегда, из выборки', async () => {
      const item = await device({ photos: true });
      fake.addEvents({ ...FACE_DENIED, picture: jpeg(1) }, { ...FACE_PASS, picture: jpeg(2) });

      const [denied, passed] = await rowsWithPhotos(item.id, 2);
      for (const [row, picture] of [
        [denied!.row, jpeg(1)],
        [passed!.row, jpeg(2)],
      ] as const) {
        await until(async () => (await storage().find(passagePhotoKeyOfRow(row))) !== null);
        const file = await storage().find(passagePhotoKeyOfRow(row));
        expect(new Uint8Array(await Bun.file(file!).arrayBuffer())).toEqual(picture);
      }
    });

    it('сохранён кадр — сигнал фотоконтроля photoControl.passage с устройством', async () => {
      const publisher = e2e.get(TransientEventsPublisher);
      const sent: string[] = [];
      const original = publisher.publish.bind(publisher);
      publisher.publish = (signal) => {
        if (signal.type === 'photoControl.passage') sent.push(signal.deviceId);
        original(signal);
      };
      try {
        const item = await device({ photos: true });
        fake.addEvents({ ...FACE_PASS, picture: jpeg(3) });
        const [passed] = await rowsWithPhotos(item.id, 1);
        await until(async () => (await storage().find(passagePhotoKeyOfRow(passed!.row))) !== null);
        // Строка и кадр приходят порознь — сигнал от каждого (троттлинг схлопывает их в SSE).
        await until(async () => sent.filter((id) => id === item.id).length >= 2);
      } finally {
        publisher.publish = original;
      }
    });

    it('включили при открытом потоке — действует сразу, без переподключения', async () => {
      const item = await device({ photos: false });
      await manager.put(`/devices/${item.id}/passage-photos`, { enabled: true });
      await tick();

      fake.addEvents({ ...FACE_PASS, picture: jpeg(3) });
      const [passed] = await rowsWithPhotos(item.id, 1);
      await until(async () => (await storage().find(passagePhotoKeyOfRow(passed!.row))) !== null);
    });

    it('проход картой — терминал кадра не снимает, и искать его нечего', async () => {
      const item = await device({ photos: true });

      fake.addEvents(CARD_PASS);
      const [card] = await rowsWithPhotos(item.id, 1);
      expect(card!.path).toBeNull();
    });

    it('свободного места меньше порога — кадр не сохраняется, проход в журнале есть', async () => {
      const item = await device({ photos: true });
      freeBytes = 0;
      fake.addEvents({ ...FACE_PASS, picture: jpeg(4) });

      const [passed] = await rowsWithPhotos(item.id, 1);
      await until(() => storage().lowSpace() !== null);
      expect(passed!.path).toBeNull();
    });
  });

  describe('отдача кадра', () => {
    it('с правом journal.view — JPEG; без права — 403; кадра нет — 404; кривой адрес — 400', async () => {
      const item = await device({ photos: true });
      fake.addEvents({ ...FACE_PASS, picture: jpeg(5) }, CARD_PASS);
      const [passed, card] = await rowsWithPhotos(item.id, 2);
      await until(async () => (await storage().find(passagePhotoKeyOfRow(passed!.row))) !== null);

      const viewer = await e2e.operator(['journal.view']);
      const res = await viewer.raw(photoUrl(passed!.row));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/jpeg');
      expect(res.headers.get('cache-control')).toContain('private');
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg(5));

      const stranger = await e2e.operator(['devices.view']);
      expect((await stranger.raw(photoUrl(passed!.row))).status).toBe(403);
      expect((await e2e.anonymous().raw(photoUrl(passed!.row))).status).toBe(401);

      expect((await viewer.get(photoUrl(card!.row))).status).toBe(404);
      expect((await viewer.get(`/events/${item.id}/0/1/photo`)).status).toBe(400);
      expect((await viewer.get(`/events/not-a-uuid/1/1/photo`)).status).toBe(400);
    });
  });
});
