import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { UI_MESSAGES, type DeviceDiagnostics, type DeviceItem, type DevicesHealth, type SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DEFAULT_DEVICE_EVENT_STREAM_SETTINGS, DEVICE_EVENT_STREAM_SETTINGS, DeviceEventStreams } from '../events/device-event-streams';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceTerminalSettings } from '../settings/device-terminal-settings';
import { IntercomPhonebookSync } from '../intercom/intercom-phonebook-sync';

const MINUTE = 60_000;
const ACS_EVENT = '/ISAPI/AccessControl/AcsEvent';

/** Polls `condition` until it holds; the runtime works in the background. */
async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(10);
  }
}

type Health = { status: string; devices: DevicesHealth };

/**
 * Health and diagnostics of the devices (step 125; stage2 plan, «Права,
 * аудит, SSE, health»): `/api/health` without a session gives only counts and
 * flags; `GET /devices/:id/diagnostics` under `devices.view` — response time,
 * the latest exchange errors, the stream and its slots, the intake. One fake
 * terminal for the file.
 */
describe('Health и диагностика устройств (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let viewer: E2eClient;
  let stranger: E2eClient;
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-DIAG-0125' }, streamHeartbeatMs: 100 });
    e2e = await createE2eApp('device-diagnostics', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, signalDebounceMs: 20, lateLogRetryMs: [100, 200, 300] })
          .overrideProvider(DEVICE_EVENT_STREAM_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_STREAM_SETTINGS, backoffInitialMs: 0, backoffMaxMs: 0, unavailableRetryMs: 60 * MINUTE }),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
    viewer = await e2e.operator(['devices.view']);
    stranger = await e2e.operator(['personas.view']);
  });

  afterAll(async () => {
    // Closing the app cuts the streams: a fetch left reading one would hang bun test.
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearFaults();
    // The fake is one terminal: devices of earlier tests leave the runtime.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
    await tick();
    await until(() => fake.subscriptions === 0);
    fake.clearEventLog();
    fake.clearJournal();
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  let counter = 0;
  /** Connected, online, adopted, its stream live. */
  async function device(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Диагностика ${counter}-${Date.now()}` });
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
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    await tick();
    await until(() => e2e.get(DeviceEventStreams).statusOf(created.body.id).state === 'live');
    await e2e.get(DeviceEvents).whenIdle();
    // Настройки терминала (с картами — на каждом подключении) идут фоном: иначе их
    // запросы попадут в журнал фейка после clearJournal.
    await e2e.get(DeviceTerminalSettings).whenIdle();
    await e2e.get(IntercomPhonebookSync).whenIdle();
    return res.body;
  }

  async function health(): Promise<{ body: Health; raw: string }> {
    const res = await e2e.anonymous().get<Health>('/health');
    expect(res.status).toBe(200);
    return { body: res.body, raw: JSON.stringify(res.body) };
  }

  async function diagnostics(deviceId: string): Promise<DeviceDiagnostics> {
    const res = await viewer.get<DeviceDiagnostics>(`/devices/${deviceId}/diagnostics`);
    expect(res.status).toBe(200);
    return res.body;
  }

  it('health без сессии: устройства по состояниям, отставание приёма, партиции — и ни имён, ни адресов, ни id', async () => {
    const item = await device();

    const { body, raw } = await health();

    // ok или degraded — смотря что на машине (часы, ключи); устройства от этого не зависят.
    expect(body.status).not.toBe('down');
    const devices = body.devices;
    expect(devices.byState.online).toBe(1);
    expect(devices.total).toBe(Object.values(devices.byState).reduce((sum, count) => sum + count, 0));
    expect(devices.byState.disabled).toBe(devices.total - 1);
    // Just read on connection: the lag is seconds, not minutes.
    expect(devices.events.maxLagSeconds).not.toBeNull();
    expect(devices.events.maxLagSeconds!).toBeLessThan(60);
    expect(devices.events).toMatchObject({ failing: 0, pollOnly: 0, storageAlarms: 0 });
    expect(devices.sync).toMatchObject({ failing: 0 });
    // EVENTS_PARTITION_LOOKAHEAD_MONTHS: the next two months are there.
    expect(devices.eventsPartitionsAhead).toBe(2);
    expect(devices.passagePhotosLowSpace).toBe(false);
    expect(devices.credentialsKeyMismatch).toBe(false);

    expect(raw).not.toContain(item.id);
    expect(raw).not.toContain(item.name);
    expect(raw).not.toContain('127.0.0.1');
    expect(raw).not.toContain('DS-DIAG');
  });

  it('диагностика — только с devices.view; без сессии и без права — отказ', async () => {
    const item = await device();
    expect((await e2e.anonymous().get(`/devices/${item.id}/diagnostics`)).status).toBe(401);
    expect((await stranger.get(`/devices/${item.id}/diagnostics`)).status).toBe(403);
    expect((await viewer.get('/devices/00000000-0000-4000-8000-000000000000/diagnostics')).status).toBe(404);
  });

  it('диагностика: время ответа, поток и его слоты, приём событий — из памяти, без запроса к терминалу', async () => {
    const item = await device();
    fake.clearJournal();

    const view = await diagnostics(item.id);

    expect(fake.journal).toHaveLength(0);
    expect(view.deviceId).toBe(item.id);
    expect(view.exchanges.answered).toBeGreaterThan(0);
    expect(view.exchanges.avgMs).not.toBeNull();
    expect(view.exchanges.maxMs!).toBeGreaterThanOrEqual(view.exchanges.avgMs!);
    // The only refusals are the fake's optional counters at connection (FDLib/Count — notSupport):
    // a refusal of the terminal is a refusal, the ring shows it.
    expect(view.exchanges.failed).toBe(view.recentErrors.length);
    for (const error of view.recentErrors) expect(error).toMatchObject({ kind: 'status', subStatusCode: 'notSupport', errorClass: 'device' });
    expect(view.queued).toBe(0);
    const capabilities = await e2e.prisma.deviceCapabilities.findUnique({ where: { deviceId: item.id } });
    expect(view.stream).toMatchObject({ state: 'live', error: null, subscribeSlots: capabilities?.subscribeSlots ?? null });
    expect(view.stream.lastDataAt).not.toBeNull();
    expect(view.events?.lastFetchAt).not.toBeNull();
    expect(view.events?.error).toBeNull();
    expect(view.sip!.dropped).toBe(0);
    expect(view.sip!.registeredUntil).not.toBeNull();
    expect(view.sip!.line.startsWith('SIP: зарегистрирован до ')).toBe(true);
    expect(view.phonebook).toEqual({ matches: true, line: UI_MESSAGES.intercom.phonebookMatches(0) });
  });

  it('отказ терминала — в кольце ошибок диагностики (метод, путь, вид, класс, код) и в health как сбой приёма', async () => {
    const item = await device();
    fake.inject({ kind: 'busy' }, { method: 'POST', path: ACS_EVENT });

    // A passage: the stream signals, the search is refused.
    fake.addEvents({ major: 5, minor: 0x4b, doorNo: 1 });
    const searchErrors = async () => (await diagnostics(item.id)).recentErrors.filter((error) => error.path === ACS_EVENT);
    await until(async () => (await searchErrors()).length > 0);

    const [error] = await searchErrors();
    expect(error).toMatchObject({ method: 'POST', kind: 'status', errorClass: 'transient', httpStatus: 503 });
    expect(error!.at).toBeString();
    await until(async () => (await diagnostics(item.id)).events?.error !== null);
    expect((await health()).body.devices.events.failing).toBe(1);

    fake.clearFaults();
  });
});
