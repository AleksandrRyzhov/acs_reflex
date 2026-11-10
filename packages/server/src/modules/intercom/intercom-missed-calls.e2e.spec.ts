import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CurrentUser, DeviceItem, ErrorResponse, IncomingCallView, MissedCallView } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { setStorageSettings } from '../../testing/storage-settings';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { startFakeRtspServer, type FakeRtspServer } from '../../testing/fake-rtsp-server';
import { startFakeSipTerminal, type FakeSipCall, type FakeSipTerminal } from '../../testing/fake-sip-terminal';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { FREE_DISK_SPACE } from '../devices/events/passage-photo-storage';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { SseHub } from '../sse/sse.hub';
import { INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './calls/intercom-call.settings';
import { IntercomCalls } from './calls/intercom-calls';
import { INTERCOM_SNAPSHOT_SETTINGS, IntercomSnapshotStore, type IntercomSnapshotSettings } from './missed/intercom-snapshot-store';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipDiagnostics } from './sip/sip-diagnostics';
import { SipStation } from './sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from './talk/intercom-talk.settings';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const GB = 1024 * 1024 * 1024;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';
const PICTURE_PATH = '/ISAPI/Streaming/channels/101/picture';

/** Похоже на JPEG ровно настолько, насколько проверяет драйвер: `FF D8` в начале. */
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 64 }, (_, i) => i), 0xff, 0xd9]);

const CALLS: IntercomCallSettings = { ringTimeoutMs: 2_500, admitDelayMs: 50 };
const SNAPSHOTS: IntercomSnapshotSettings = { minFreeBytes: GB, freeSpaceCheckMs: 0, sweepIntervalMs: 0, takeTimeoutMs: 600 };

/**
 * Шаг 217: пропущенный вызов — строка, адресаты и снимок звонящего в файле;
 * отвеченный — без файла; снимок не успел — без фото; чужое — 404; срок и место на диске.
 */
describe('Пропущенные вызовы домофона (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let boris: E2eClient;
  let stranger: E2eClient;
  let isapi: FakeIsapiDevice;
  let rtsp: FakeRtspServer;
  let terminal: FakeSipTerminal;
  let snapshotsDir: string;
  let deviceId: string;
  let annaId: string;
  let borisId: string;
  let freeBytes = 10 * GB;
  let pictureDelayMs = 0;
  let pictures = 0;
  const tracked: FakeSipCall[] = [];
  const ears: Array<() => Promise<void>> = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    snapshotsDir = await mkdtemp(join(tmpdir(), 'reflex-intercom-snapshots-'));
    rtsp = await startFakeRtspServer({ username: CREDENTIALS.login, password: CREDENTIALS.password, gopLength: 25 });
    isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-MISS-0217' }, rtsp });
    isapi.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    isapi.route('GET', PICTURE_PATH, async () => {
      pictures += 1;
      if (pictureDelayMs > 0) await Bun.sleep(pictureDelayMs);
      return new Response(JPEG, { headers: { 'Content-Type': 'image/jpeg' } });
    });
    e2e = await createE2eApp('intercom-missed', {
      config: { intercomSnapshotsDir: snapshotsDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue({ ...DEFAULT_INTERCOM_TALK_SETTINGS, connectTimeoutMs: 1_000 })
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue(CALLS)
          .overrideProvider(INTERCOM_SNAPSHOT_SETTINGS)
          .useValue(SNAPSHOTS)
          .overrideProvider(FREE_DISK_SPACE)
          .useValue(async () => freeBytes),
    });
    await setStorageSettings(e2e, { intercomSnapshotsRetentionDays: 30 });
    admin = await e2e.operator(['devices.manage', 'intercom.manage', 'users.update', 'journal.view']);
    anna = await e2e.operator();
    boris = await e2e.operator();
    stranger = await e2e.operator();
    annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;
    borisId = (await boris.get<CurrentUser>('/auth/me')).body.id;

    const created = await admin.post<DeviceItem>('/devices', { name: 'Вход в цех' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = { host: '127.0.0.1', port: isapi.port, scheme: 'http' as const, ...CREDENTIALS };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, deviceId, 'rx217001', SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(deviceId);
    await e2e.get(SipStation).settled();
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();

    expect(
      (await admin.post('/intercom/numbers', {
        number: '5',
        name: 'Начальник производства',
        canOpenDoor: false,
        allTerminals: true,
        recipientIds: [annaId, borisId],
      })).status,
    ).toBe(201);

    terminal = await startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username: 'rx217001',
      password: SIP_PASSWORD,
    });
  });

  afterEach(async () => {
    freeBytes = 10 * GB;
    pictureDelayMs = 0;
    await Promise.all(ears.splice(0).map((close) => close()));
    await Promise.all(
      tracked.splice(0).map(async (sip) => {
        await sip.cancel().catch(() => undefined);
        await sip.bye().catch(() => undefined);
      }),
    );
    if (e2e) await until(() => e2e.get(IntercomCalls).state.calls === 0, 5_000).catch(() => undefined);
  });

  afterAll(async () => {
    await terminal?.close();
    await e2e?.close();
    await isapi?.stop();
    await rtsp?.stop();
    if (snapshotsDir) await rm(snapshotsDir, { recursive: true, force: true });
  });

  /** Адресат в сети: SSE открыт, пока тест не кончится. */
  async function online(client: E2eClient, userId: string): Promise<void> {
    const controller = new AbortController();
    const response = await client.raw('/sse', { signal: controller.signal });
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const reader = response.body.getReader();
    const pump = (async () => {
      try {
        while (!(await reader.read()).done) {
          // кадры не нужны
        }
      } catch {
        // отмена
      }
    })();
    ears.push(async () => {
      controller.abort();
      await pump;
    });
    await until(() => e2e.get(SseHub).connectionsOf(userId).length > 0);
  }

  async function dial(): Promise<FakeSipCall> {
    const sip = await terminal.dial('5');
    tracked.push(sip);
    await sip.waitFor(180, 3_000);
    return sip;
  }

  async function nextMissed(before: number): Promise<{ id: string; hasSnapshot: boolean; reason: string; occurredAt: Date }> {
    await until(async () => (await e2e.prisma.intercomMissedCall.count()) === before + 1, 6_000);
    const row = await e2e.prisma.intercomMissedCall.findFirstOrThrow({ orderBy: { occurredAt: 'desc' } });
    return row;
  }

  async function files(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path);
        else found.push(path);
      }
    };
    await walk(snapshotsDir);
    return found;
  }

  it('нет ответа → строка, адресаты, файл снимка', async () => {
    await online(anna, annaId);
    const before = await e2e.prisma.intercomMissedCall.count();
    await dial();
    const row = await nextMissed(before);

    expect(row.reason).toBe('noAnswer');
    expect(row.hasSnapshot).toBe(true);
    const stored = await e2e.prisma.intercomMissedCall.findUniqueOrThrow({ where: { id: row.id }, include: { recipients: true } });
    expect(stored).toMatchObject({
      deviceId,
      deviceNameSnapshot: 'Вход в цех',
      numberSnapshot: '5',
      numberNameSnapshot: 'Начальник производства',
      origin: 'sip',
    });
    expect(stored.ringSeconds).toBeGreaterThanOrEqual(2);
    expect(stored.recipients.map((item) => item.userId).sort()).toEqual([annaId, borisId].sort());

    const day = row.occurredAt.toISOString().slice(0, 10).split('-');
    expect(await files()).toEqual([join(snapshotsDir, day[0]!, day[1]!, day[2]!, `${row.id}.jpg`)]);

    const list = await anna.get<MissedCallView[]>('/intercom/calls/missed');
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({
      id: row.id,
      device: { id: deviceId, name: 'Вход в цех' },
      number: { number: '5', name: 'Начальник производства' },
      origin: 'sip',
      reason: 'noAnswer',
      hasSnapshot: true,
    });

    const picture = await anna.raw(`/intercom/calls/missed/${row.id}/snapshot`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get('content-type')).toBe('image/jpeg');
    expect(picture.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(new Uint8Array(await picture.arrayBuffer())).toEqual(JPEG);

    // Журнал администратора ведёт к снимку.
    const event = await e2e.prisma.event.findFirstOrThrow({ where: { type: 'intercom.callMissed' }, orderBy: { id: 'desc' } });
    expect(event).toMatchObject({ entityType: 'intercomMissedCall', entityId: row.id });
    const journal = await admin.get<{ items: Array<{ id: string; photoUrl: string | null }> }>('/events?types=intercom.callMissed');
    expect(journal.body.items.find((item) => item.id === event.id.toString())?.photoUrl).toBe(
      `/api/intercom/calls/missed/${row.id}/snapshot`,
    );
  });

  it('ответили — файла нет', async () => {
    await online(anna, annaId);
    const before = await e2e.prisma.intercomMissedCall.count();
    const filesBefore = await files();
    const picturesBefore = pictures;
    await dial();
    let view: IncomingCallView | undefined;
    await until(async () => {
      view = (await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.find((item) => item.state === 'ringing');
      return view !== undefined;
    });
    // Снимок снят в начале звонка — и выброшен после ответа.
    await until(() => pictures > picturesBefore);
    expect((await anna.post(`/intercom/calls/${view!.callId}/answer`)).status).toBe(201);
    expect((await anna.post(`/intercom/calls/${view!.callId}/hangup`)).status).toBe(204);
    await until(() => e2e.get(IntercomCalls).state.calls === 0);
    await Bun.sleep(200);
    expect(await e2e.prisma.intercomMissedCall.count()).toBe(before);
    expect(await files()).toEqual(filesBefore);
  });

  it('снимок не снялся за 3 с — без фото', async () => {
    pictureDelayMs = 2_000;
    const before = await e2e.prisma.intercomMissedCall.count();
    const filesBefore = await files();
    const startedAt = performance.now();
    // Никого нет в сети — пропущенный сразу, но ждёт снимок не дольше срока снятия.
    await dial();
    const row = await nextMissed(before);
    expect(performance.now() - startedAt).toBeLessThan(SNAPSHOTS.takeTimeoutMs + 1_500);
    expect(row.reason).toBe('unavailable');
    expect(row.hasSnapshot).toBe(false);
    expect(await files()).toEqual(filesBefore);
    const snapshot = await anna.get<ErrorResponse>(`/intercom/calls/missed/${row.id}/snapshot`);
    expect(snapshot.status).toBe(404);
    expect(snapshot.body.code).toBe('intercom.snapshotNotFound');
    const list = await anna.get<MissedCallView[]>('/intercom/calls/missed');
    expect(list.body.find((item) => item.id === row.id)).toMatchObject({ reason: 'unavailable', hasSnapshot: false });
  });

  it('чужой пропущенный и чужой снимок — 404', async () => {
    const row = await e2e.prisma.intercomMissedCall.findFirstOrThrow({ where: { hasSnapshot: true } });
    expect((await stranger.get<MissedCallView[]>('/intercom/calls/missed')).body).toEqual([]);
    const foreign = await stranger.get<ErrorResponse>(`/intercom/calls/missed/${row.id}/snapshot`);
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe('intercom.snapshotNotFound');
    // Нет такого — тот же ответ.
    expect((await anna.get(`/intercom/calls/missed/${crypto.randomUUID()}/snapshot`)).status).toBe(404);
    expect((await anna.get('/intercom/calls/missed/not-a-uuid/snapshot')).status).toBe(400);
    // Администратор видит любой.
    expect((await admin.raw(`/intercom/calls/missed/${row.id}/snapshot`)).status).toBe(200);
  });

  it('`all=1` без `intercom.manage` — 403', async () => {
    const denied = await anna.get<ErrorResponse>('/intercom/calls/missed?all=1');
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('permission.denied');
    // Администратор не адресат: своих нет, все — есть.
    expect((await admin.get<MissedCallView[]>('/intercom/calls/missed')).body).toEqual([]);
    const all = await admin.get<MissedCallView[]>('/intercom/calls/missed?all=1');
    expect(all.status).toBe(200);
    expect(all.body.length).toBe(await e2e.prisma.intercomMissedCall.count());
    // `since` в будущем — пусто; раньше недели — обрезается до недели.
    expect((await anna.get<MissedCallView[]>(`/intercom/calls/missed?since=${new Date(Date.now() + MINUTE).toISOString()}`)).body).toEqual([]);
    const old = new Date(Date.now() - 30 * DAY).toISOString();
    await e2e.prisma.intercomMissedCall.create({
      data: {
        id: crypto.randomUUID(),
        occurredAt: new Date(Date.now() - 8 * DAY),
        deviceNameSnapshot: 'Старый',
        numberSnapshot: '5',
        numberNameSnapshot: 'Начальник производства',
        origin: 'sip',
        reason: 'noAnswer',
        ringSeconds: 3,
        hasSnapshot: false,
        recipients: { create: { userId: annaId } },
      },
    });
    const week = await anna.get<MissedCallView[]>(`/intercom/calls/missed?since=${old}`);
    expect(week.body.some((item) => item.device.name === 'Старый')).toBe(false);
  });

  it('уборка по сроку удаляет файл, API — 404', async () => {
    const row = await e2e.prisma.intercomMissedCall.findFirstOrThrow({ where: { hasSnapshot: true } });
    expect((await anna.raw(`/intercom/calls/missed/${row.id}/snapshot`)).status).toBe(200);
    expect(await e2e.get(IntercomSnapshotStore).sweep(Date.now() + 32 * DAY)).toBeGreaterThan(0);
    expect(await files()).toEqual([]);
    expect((await anna.get(`/intercom/calls/missed/${row.id}/snapshot`)).status).toBe(404);
    // Строка не тронута: код приложения пропущенные не меняет.
    expect((await e2e.prisma.intercomMissedCall.findUniqueOrThrow({ where: { id: row.id } })).hasSnapshot).toBe(true);
  });

  it('< 1 ГБ — не пишет', async () => {
    freeBytes = GB - 1;
    const before = await e2e.prisma.intercomMissedCall.count();
    await dial();
    const row = await nextMissed(before);
    expect(row.reason).toBe('unavailable');
    expect(row.hasSnapshot).toBe(false);
    expect(await files()).toEqual([]);
  });
});

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(15);
  }
}
