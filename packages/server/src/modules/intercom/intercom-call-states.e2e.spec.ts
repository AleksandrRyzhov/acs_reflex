import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CurrentUser, DeviceItem, IncomingCallView } from '@reflex/shared';
import type { IntercomCallStateChanged } from '../../common/events/domain-events.map';
import { DomainEventsService } from '../../common/events/domain-events.service';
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
import { INTERCOM_SNAPSHOT_SETTINGS, type IntercomSnapshotSettings } from './missed/intercom-snapshot-store';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipDiagnostics } from './sip/sip-diagnostics';
import { SipStation } from './sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from './talk/intercom-talk.settings';

const MINUTE = 60_000;
const GB = 1024 * 1024 * 1024;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-90' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 64 }, (_, i) => i), 0xff, 0xd9]);
const CALLS: IntercomCallSettings = { ringTimeoutMs: 1_500, admitDelayMs: 20 };
const SNAPSHOTS: IntercomSnapshotSettings = { minFreeBytes: GB, freeSpaceCheckMs: 0, sweepIntervalMs: 0, takeTimeoutMs: 400 };

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 6_000): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Шаг 180: движок вызовов сообщает о смене состояния — рассылкам это единственный источник. */
describe('Состояния вызова домофона (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let annaId: string;
  let annaName: string;
  let isapi: FakeIsapiDevice;
  let rtsp: FakeRtspServer;
  let terminal: FakeSipTerminal;
  let snapshotsDir: string;
  let deviceId: string;
  let pictureDelayMs = 0;
  const tracked: FakeSipCall[] = [];
  const ears: Array<() => Promise<void>> = [];
  const events: IntercomCallStateChanged[] = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    snapshotsDir = await mkdtemp(join(tmpdir(), 'reflex-intercom-states-'));
    rtsp = await startFakeRtspServer({ username: CREDENTIALS.login, password: CREDENTIALS.password, gopLength: 25 });
    isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-CALL-STATE' }, rtsp });
    isapi.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    isapi.route('GET', '/ISAPI/Streaming/channels/101/picture', async () => {
      if (pictureDelayMs > 0) await Bun.sleep(pictureDelayMs);
      return new Response(JPEG, { headers: { 'Content-Type': 'image/jpeg' } });
    });
    e2e = await createE2eApp('intercom-call-states', {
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
          .useValue(async () => 10 * GB),
    });
    await setStorageSettings(e2e, { intercomSnapshotsRetentionDays: 30 });
    e2e.get(DomainEventsService).on('intercom.callStateChanged', (event) => events.push(event));
    admin = await e2e.operator(['devices.manage', 'intercom.manage', 'users.update']);
    anna = await e2e.operator();
    const me = (await anna.get<CurrentUser>('/auth/me')).body;
    annaId = me.id;
    annaName = me.displayName;

    const created = await admin.post<DeviceItem>('/devices', { name: 'Вход в цех' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = { host: '127.0.0.1', port: isapi.port, scheme: 'http' as const, ...CREDENTIALS };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, deviceId, 'rx180001', SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(deviceId);
    await e2e.get(SipStation).settled();
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();

    expect(
      (
        await admin.post('/intercom/numbers', {
          number: '5',
          name: 'Начальник производства',
          canOpenDoor: false,
          allTerminals: true,
          recipientIds: [annaId],
        })
      ).status,
    ).toBe(201);

    terminal = await startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username: 'rx180001',
      password: SIP_PASSWORD,
    });
  });

  afterEach(async () => {
    pictureDelayMs = 0;
    await Promise.all(ears.splice(0).map((close) => close()));
    await Promise.all(
      tracked.splice(0).map(async (sip) => {
        await sip.cancel().catch(() => undefined);
        await sip.bye().catch(() => undefined);
      }),
    );
    if (e2e) await until(() => e2e.get(IntercomCalls).state.calls === 0, 5_000).catch(() => undefined);
    events.length = 0;
  });

  afterAll(async () => {
    await terminal?.close();
    await e2e?.close();
    await isapi?.stop();
    await rtsp?.stop();
    if (snapshotsDir) await rm(snapshotsDir, { recursive: true, force: true });
  });

  async function online(): Promise<void> {
    const controller = new AbortController();
    const response = await anna.raw('/sse', { signal: controller.signal });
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
    await until(() => e2e.get(SseHub).connectionsOf(annaId).length > 0);
  }

  async function dial(): Promise<FakeSipCall> {
    const sip = await terminal.dial('5');
    tracked.push(sip);
    await sip.waitFor(180, 3_000);
    return sip;
  }

  const states = () => events.map((event) => event.state);

  it('адресат в сети, нет ответа: ringing со снимком, затем missed', async () => {
    await online();
    await dial();
    await until(() => states().includes('missed'));

    expect(states()).toEqual(['ringing', 'missed']);
    const [ring, miss] = events as [Extract<IntercomCallStateChanged, { state: 'ringing' }>, Extract<IntercomCallStateChanged, { state: 'missed' }>];
    expect(ring).toMatchObject({ deviceId, deviceName: 'Вход в цех', numberValue: '5', numberName: 'Начальник производства' });
    expect(new Uint8Array((await ring.snapshot)!)).toEqual(JPEG);
    expect(miss.callId).toBe(ring.callId);
    expect(miss.hasSnapshot).toBe(true);
    expect(miss.ringSeconds).toBeGreaterThanOrEqual(1);
    const row = await e2e.prisma.intercomMissedCall.findUniqueOrThrow({ where: { id: miss.missedCallId } });
    expect(row.occurredAt).toEqual(miss.occurredAt);
  });

  it('никого нет в сети: только missed, без ringing', async () => {
    await dial();
    await until(() => states().includes('missed'));
    await Bun.sleep(100);
    expect(states()).toEqual(['missed']);
    expect(events[0]).toMatchObject({ state: 'missed', hasSnapshot: true });
  });

  it('снимок не успел: ringing без кадра, missed без снимка', async () => {
    pictureDelayMs = 1_200;
    await online();
    await dial();
    await until(() => states().includes('missed'));

    const [ring, miss] = events as [Extract<IntercomCallStateChanged, { state: 'ringing' }>, Extract<IntercomCallStateChanged, { state: 'missed' }>];
    expect(await ring.snapshot).toBeNull();
    expect(miss.hasSnapshot).toBe(false);
  });

  it('ответили и положили: ringing, answered с именем, ended', async () => {
    await online();
    await dial();
    let view: IncomingCallView | undefined;
    await until(async () => {
      view = (await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.find((item) => item.state === 'ringing');
      return view !== undefined;
    });

    expect((await anna.post(`/intercom/calls/${view!.callId}/answer`)).status).toBe(201);
    expect((await anna.post(`/intercom/calls/${view!.callId}/hangup`)).status).toBe(204);
    await until(() => states().includes('ended'));

    expect(states()).toEqual(['ringing', 'answered', 'ended']);
    expect(events[1]).toMatchObject({ state: 'answered', byName: annaName });
  });
});
