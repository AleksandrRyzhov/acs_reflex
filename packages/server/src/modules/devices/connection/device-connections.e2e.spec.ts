import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DeviceItem, DeviceProbeResult, DeviceStatus, ErrorResponse, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { SseHub } from '../../sse/sse.hub';
import { DeviceExchangeLog } from '../diagnostics/device-exchange-log';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from './device-connection.constants';
import { DeviceConnections } from './device-connections';

const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');

/**
 * The connection state machine against the fake terminal (step 94). The timer
 * is off in tests; each `tick()` is one supervisor pass plus waiting for the
 * attempts it started. Pauses are zero, so every tick attempts again; the
 * delay of «связь потеряна» is set per test.
 *
 * Nonce expiry (`authExpired`) needs a fake with another nonce lifetime —
 * device-connection-nonce.e2e.spec.ts; a replaced certificate needs HTTPS —
 * device-probe-https.e2e.spec.ts.
 */
describe('Связь с устройством (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let persons = 3;
  const settings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60_000,
    livenessIntervalMs: 0,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice();
    // Counters are state of the fake, not samples (fake-isapi-device.ts): the test owns them.
    fake.route('GET', '/ISAPI/AccessControl/UserInfo/Count', () =>
      Response.json({ UserInfoCount: { userNumber: persons, bindFaceUserNumber: 0, bindCardUserNumber: 0 } }),
    );
    fake.route('GET', '/ISAPI/AccessControl/CardInfo/Count', () => Response.json({ CardInfoCount: { cardNumber: 2 } }));
    e2e = await createE2eApp('device-connections', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(settings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearJournal();
    fake.clearFaults();
    fake.unlock();
    settings.lostAuditDelayMs = 60_000;
    settings.livenessIntervalMs = 0;
    settings.offlineGraceMs = 0;
    persons = 3;
    // The fake is one terminal: devices of earlier tests leave the runtime,
    // and each test connects it afresh as its own device.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
  }

  function connection(overrides: Partial<SaveDeviceConnectionDto> = {}): SaveDeviceConnectionDto {
    return {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      ...overrides,
    };
  }

  let counter = 0;
  async function device(overrides: Partial<SaveDeviceConnectionDto> = {}): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Связь ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection(overrides));
    expect(res.status).toBe(200);
    return res.body;
  }

  async function status(deviceId: string): Promise<DeviceStatus> {
    const res = await manager.get<DeviceStatus>(`/devices/${deviceId}/status`);
    expect(res.status).toBe(200);
    return res.body;
  }

  function events(deviceId: string, type: string) {
    return e2e.prisma.event.findMany({ where: { deviceId, type }, orderBy: { occurredAt: 'asc' } });
  }

  const paths = () => fake.journal.map((record) => record.path);

  it('подключение: на связи, идентичность, полная строка capabilities и счётчики', async () => {
    const item = await device();

    await tick();

    const state = await status(item.id);
    expect(state).toMatchObject({ state: 'online', error: null, nextAttemptAt: null, countsChanged: false });
    expect(state.since).not.toBeNull();
    expect(state.lastSeenAt).not.toBeNull();
    // No FDLib/Count route in the fake: a missing counter is null, not a failed connect.
    expect(state.counts).toEqual({ persons: 3, cards: 2, faces: null });

    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id }, include: { capabilities: true } });
    expect(row.serialNumber).not.toBeNull();
    expect(row.capabilities).toMatchObject({
      firmwareVersion: row.firmwareVersion,
      maxPersons: 1500,
      templateNoFirst: 3,
      templateNoLast: 128,
      nameMaxBytes: 128,
      eventPageSize: 30,
      supportsSerialNoSearch: true,
      subscribeSlots: 5,
    });
    // Identity from the terminal is not an operator's change: nothing in the journal.
    expect(await e2e.prisma.event.count({ where: { deviceId: item.id, type: { not: 'device.created' } } })).toBe(1);
  });

  it('смена состояния — транзитный device.statusChanged; проверка «на связи» без перемен кадра не даёт', async () => {
    const hub = e2e.get(SseHub);
    const signals: { type: string; data: Readonly<Record<string, string>> }[] = [];
    const original = hub.broadcastTransient.bind(hub);
    hub.broadcastTransient = (type, data) => {
      signals.push({ type, data });
      original(type, data);
    };
    try {
      const item = await device();
      const ofDevice = () => signals.filter((signal) => signal.data.deviceId === item.id);

      await tick();
      expect(ofDevice()).toEqual([{ type: 'device.statusChanged', data: { deviceId: item.id } }]);

      await tick();
      expect(ofDevice()).toHaveLength(1);
      // Nothing of it reaches the journal: the state lives in memory.
      expect(await e2e.prisma.event.count({ where: { deviceId: item.id, type: 'device.statusChanged' } })).toBe(0);
    } finally {
      hub.broadcastTransient = original;
    }
  });

  it('состояние — по праву devices.view; без него 403', async () => {
    const item = await device();
    const viewer = await e2e.operator(['devices.view']);
    const stranger = await e2e.operator(['positions.view']);

    expect((await viewer.get(`/devices/${item.id}/status`)).status).toBe(200);
    expect((await stranger.get(`/devices/${item.id}/status`)).status).toBe(403);
    expect((await viewer.get('/devices/00000000-0000-4000-8000-000000000000/status')).status).toBe(404);
  });

  it('на связи — одна проверка deviceInfo; capabilities перечитываются только при смене прошивки', async () => {
    const item = await device();
    await tick();
    fake.clearJournal();

    await tick();
    // One GET, or two with a digest handshake when the cached nonce went stale.
    expect(paths().length).toBeGreaterThan(0);
    expect(new Set(paths())).toEqual(new Set(['/ISAPI/System/deviceInfo']));

    fake.clearJournal();
    fake.setIdentity({ firmwareVersion: 'V4.99.0 build 260901' });
    await tick();

    expect(paths()).toContain('/ISAPI/AccessControl/UserInfo/capabilities?format=json');
    const capabilities = await e2e.prisma.deviceCapabilities.findUniqueOrThrow({ where: { deviceId: item.id } });
    expect(capabilities.firmwareVersion).toBe('V4.99.0 build 260901');
    expect((await status(item.id)).state).toBe('online');
  });

  it('нет связи: «потеряна» — только после задержки и один раз, «восстановлена» — с длительностью', async () => {
    const item = await device();
    await tick();

    fake.inject({ kind: 'busy' });
    await tick();
    const offline = await status(item.id);
    expect(offline.state).toBe('offline');
    expect(offline.error?.code).toBe('device.busy');
    expect(offline.nextAttemptAt).not.toBeNull();
    // A blink is not an outage.
    expect(await events(item.id, 'device.connectionLost')).toHaveLength(0);

    settings.lostAuditDelayMs = 50;
    await Bun.sleep(80);
    await tick();
    await tick();
    await tick();
    expect(await events(item.id, 'device.connectionLost')).toHaveLength(1);
    const lost = await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } });
    expect(lost.connectionLostAt).not.toBeNull();

    fake.clearFaults();
    await tick();

    expect((await status(item.id)).state).toBe('online');
    const restored = await events(item.id, 'device.connectionRestored');
    expect(restored).toHaveLength(1);
    expect(restored[0]!.summary).toMatch(/связи не было \d+ с$/);
    expect(restored[0]!.actorUserId).toBeNull();
    const back = await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } });
    expect(back.connectionLostAt).toBeNull();
  });

  it('пропуск проверки в пределах окна — не обрыв: на связи, то же подключение, без кадра статуса', async () => {
    settings.offlineGraceMs = 60_000;
    const item = await device();
    await tick();
    const connections = e2e.get(DeviceConnections);
    const connectedAt = connections.onlineSince(item.id);
    expect(connectedAt).not.toBeNull();

    const hub = e2e.get(SseHub);
    const signals: string[] = [];
    const original = hub.broadcastTransient.bind(hub);
    hub.broadcastTransient = (type, data) => {
      if (data.deviceId === item.id) signals.push(type);
      original(type, data);
    };
    try {
      // The socket drops twice in a row — a switch blinking.
      fake.inject({ kind: 'drop' });
      await tick();
      await tick();
      expect((await status(item.id)).state).toBe('online');

      fake.clearFaults();
      fake.clearJournal();
      await tick();

      const state = await status(item.id);
      expect(state).toMatchObject({ state: 'online', error: null });
      // The same connection: no reconnect work (counters are read only on a connect).
      expect(connections.onlineSince(item.id)).toBe(connectedAt);
      expect(paths()).not.toContain('/ISAPI/AccessControl/UserInfo/Count');
      expect(signals).toHaveLength(0);
      expect(await events(item.id, 'device.connectionLost')).toHaveLength(0);
    } finally {
      hub.broadcastTransient = original;
    }
  });

  it('пропуски дольше окна — «нет связи», отсчёт простоя от первого пропуска', async () => {
    settings.offlineGraceMs = 50;
    const item = await device();
    await tick();

    fake.inject({ kind: 'drop' });
    const firstMissFrom = Date.now();
    await tick();
    const firstMissTo = Date.now();
    expect((await status(item.id)).state).toBe('online');

    await Bun.sleep(80);
    await tick();

    const offline = await status(item.id);
    expect(offline.state).toBe('offline');
    const since = Date.parse(offline.since!);
    expect(since).toBeGreaterThanOrEqual(firstMissFrom);
    expect(since).toBeLessThanOrEqual(firstMissTo);
  });

  it('обрыв на другом канале сразу запускает проверку связи, ответ — откладывает её', async () => {
    settings.livenessIntervalMs = 60 * 60_000;
    const item = await device();
    await tick();
    fake.clearJournal();

    // Online, the interval far away: a tick sends nothing.
    await tick();
    expect(paths()).toEqual([]);

    // A request of another channel (sync, events) lost the line.
    const lost = new IsapiError({ kind: 'timeout', errorClass: 'unknownOutcome', method: 'PUT', path: '/ISAPI/AccessControl/UserInfo/SetUp' });
    e2e.get(DeviceExchangeLog).record(item.id, { method: 'PUT', path: '/ISAPI/AccessControl/UserInfo/SetUp', ms: 10_000, error: lost });
    await tick();
    expect(paths()).toContain('/ISAPI/System/deviceInfo');
    expect((await status(item.id)).state).toBe('online');

    // An answer on another channel is a sign of life: the check stays put.
    fake.clearJournal();
    e2e.get(DeviceExchangeLog).record(item.id, { method: 'GET', path: '/ISAPI/AccessControl/AcsEvent', ms: 30, error: null });
    await tick();
    expect(paths()).toEqual([]);
  });

  it('простой, записанный до перезапуска, продолжается: без второй «потеряна», длительность — от его начала', async () => {
    const item = await device();
    // As left by the previous server process: the terminal was offline for 10 minutes.
    await e2e.prisma.device.update({
      where: { id: item.id },
      data: { connectionLostAt: new Date(Date.now() - 10 * 60_000) },
    });

    await tick();

    expect((await status(item.id)).state).toBe('online');
    expect(await events(item.id, 'device.connectionLost')).toHaveLength(0);
    const restored = await events(item.id, 'device.connectionRestored');
    expect(restored).toHaveLength(1);
    expect(restored[0]!.summary).toContain('связи не было 10 мин');
  });

  it('сверка счётчиков: изменились, пока связи не было, — countsChanged', async () => {
    const item = await device();
    await tick();

    fake.inject({ kind: 'busy' });
    await tick();
    persons = 4;
    fake.clearFaults();
    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('online');
    expect(state.counts?.persons).toBe(4);
    expect(state.countsChanged).toBe(true);
  });

  it('неверный пароль: флаг в БД и одна запись в журнале, дальше к терминалу ни одного запроса', async () => {
    const item = await device({ password: 'wrong-password' });

    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('authFailed');
    expect(state.error?.code).toBe('device.authStopped');
    expect(fake.failures).toBe(1);
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).authFailedAt).not.toBeNull();
    const audit = await events(item.id, 'device.authFailed');
    expect(audit).toHaveLength(1);
    // Номер строки журнала — BIGINT (ADR-0023, п. 3): JSON.stringify без замены на нём падает.
    expect(JSON.stringify(audit, (_key, value) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain('wrong-password');

    fake.clearJournal();
    await tick();
    await tick();
    expect(fake.journal).toHaveLength(0);
    expect(await events(item.id, 'device.authFailed')).toHaveLength(1);
  });

  it('флаг «пароль отвергнут» переживает перезапуск: ни одного запроса; выход — новый пароль', async () => {
    const item = await device();
    // Stored by the previous process: a fresh one must not spend a new attempt.
    await e2e.prisma.device.update({ where: { id: item.id }, data: { authFailedAt: new Date() } });

    await tick();
    expect(fake.journal).toHaveLength(0);
    expect((await status(item.id)).state).toBe('authFailed');

    // Same login, the password entered again: the flag goes with the old password.
    const res = await manager.put<DeviceItem>(`/devices/${item.id}/connection`, connection());
    expect(res.status).toBe(200);
    await tick();

    expect((await status(item.id)).state).toBe('online');
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).authFailedAt).toBeNull();
  });

  it('выход — «повторить»: проверка связи делает одну попытку и снимает флаг', async () => {
    const item = await device();
    await e2e.prisma.device.update({ where: { id: item.id }, data: { authFailedAt: new Date() } });

    const probe = await manager.post<DeviceProbeResult>(`/devices/${item.id}/probe`, {});

    expect(probe.status).toBe(200);
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).authFailedAt).toBeNull();
    await tick();
    expect((await status(item.id)).state).toBe('online');
  });

  it('проверка связи с неверным паролем пишет флаг так же, как фон: фон больше не пробует', async () => {
    const item = await device({ password: 'wrong-password' });

    const probe = await manager.post<ErrorResponse>(`/devices/${item.id}/probe`, {});
    expect(probe.body.code).toBe('device.authFailed');
    expect(await events(item.id, 'device.authFailed')).toHaveLength(1);

    fake.clearJournal();
    await tick();
    expect(fake.journal).toHaveLength(0);
    expect(fake.failures).toBe(1);
    expect((await status(item.id)).state).toBe('authFailed');
  });

  it('принятое устройство: другой серийный номер — карантин в БД и журнале, дальше ни одного запроса', async () => {
    const item = await device();
    await tick();
    await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });

    fake.setIdentity({ serialNumber: 'DS-REPLACED-0094' });
    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('identityMismatch');
    expect(state.error?.code).toBe('device.identityMismatch');
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.adoptionState).toBe('replaced');
    // The stored identity stays the adopted terminal's.
    expect(row.serialNumber).not.toBe('DS-REPLACED-0094');
    const audit = await events(item.id, 'device.identityMismatch');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.summary).toContain('DS-REPLACED-0094');

    fake.clearJournal();
    await tick();
    expect(fake.journal).toHaveLength(0);
    expect(await events(item.id, 'device.identityMismatch')).toHaveLength(1);
  });

  it('непринятое устройство берёт идентичность терминала молча, как проверка связи', async () => {
    const item = await device();
    await tick();

    fake.setIdentity({ serialNumber: 'DS-SWAPPED-0094' });
    await tick();

    expect((await status(item.id)).state).toBe('online');
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).serialNumber).toBe('DS-SWAPPED-0094');
    expect(await events(item.id, 'device.identityMismatch')).toHaveLength(0);
  });

  it('терминал уже подключён как другое устройство — identityMismatch со ссылкой на него, без записи', async () => {
    const first = await device();
    await tick();
    const second = await device();

    await tick();

    const state = await status(second.id);
    expect(state.state).toBe('identityMismatch');
    expect(state.error?.code).toBe('device.serialNumberTaken');
    expect(state.error?.message).toContain(first.name);
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: second.id } })).serialNumber).toBeNull();
    expect((await status(first.id)).state).toBe('online');
  });

  it('HTTPS без подтверждённого сертификата — «не настроено», пароль не уходит', async () => {
    const item = await device({ scheme: 'https' });

    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('unconfigured');
    expect(state.error?.code).toBe('device.certificateNotConfirmed');
    expect(fake.journal).toHaveLength(0);
  });

  it('выключенное устройство — disabled, к терминалу ни одного запроса', async () => {
    const item = await device();
    await e2e.prisma.device.update({ where: { id: item.id }, data: { enabled: false } });

    await tick();

    expect((await status(item.id)).state).toBe('disabled');
    expect(fake.journal).toHaveLength(0);
  });

  it('терминал без обязательного (поиск событий по номеру) — unsupported с перечнем', async () => {
    const item = await device();
    fake.route('GET', '/ISAPI/AccessControl/AcsEvent/capabilities', () => notSupportResponse());
    try {
      await tick();

      const state = await status(item.id);
      expect(state.state).toBe('unsupported');
      expect(state.error?.code).toBe('device.unsupported');
      expect(state.error?.message).toContain('AcsEvent');
    } finally {
      const body = readFileSync(join(SAMPLES, 'events/acsEvent-capabilities.json'), 'utf8');
      fake.route('GET', '/ISAPI/AccessControl/AcsEvent/capabilities', () => new Response(body));
    }
  });

  // --- Шаг 96: столбец статуса, включение и выключение, подтверждение замены ---

  it('GET /devices/statuses — состояние каждого устройства одним запросом, по праву devices.view', async () => {
    const online = await device();
    const disabled = await device();
    await e2e.prisma.device.update({ where: { id: disabled.id }, data: { enabled: false } });
    await tick();

    const viewer = await e2e.operator(['devices.view']);
    const res = await viewer.get<DeviceStatus[]>('/devices/statuses');

    expect(res.status).toBe(200);
    const byId = new Map(res.body.map((item) => [item.deviceId, item]));
    expect(byId.get(online.id)).toEqual(await status(online.id));
    expect(byId.get(disabled.id)?.state).toBe('disabled');
    // Every device, not only the ones the runtime keeps a connection to.
    expect(res.body).toHaveLength(await e2e.prisma.device.count());

    const nobody = await e2e.operator([]);
    expect((await nobody.get<ErrorResponse>('/devices/statuses')).status).toBe(403);
  });

  it('выключение: связь не держим, запись в журнале; повторное — без записи; включение — снова на связи', async () => {
    const item = await device();
    await tick();
    expect((await status(item.id)).state).toBe('online');

    const off = await manager.put<DeviceItem>(`/devices/${item.id}/enabled`, { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);
    fake.clearJournal();
    await tick();
    expect((await status(item.id)).state).toBe('disabled');
    expect(fake.journal).toHaveLength(0);

    expect((await manager.put(`/devices/${item.id}/enabled`, { enabled: false })).status).toBe(200);
    const disabledEvents = await events(item.id, 'device.disabled');
    expect(disabledEvents).toHaveLength(1);
    expect(disabledEvents[0]!.summary).toBe(`Устройство ${item.name} выключено`);

    const on = await manager.put<DeviceItem>(`/devices/${item.id}/enabled`, { enabled: true });
    expect(on.body.enabled).toBe(true);
    await tick();
    expect((await status(item.id)).state).toBe('online');
    expect(await events(item.id, 'device.enabled')).toHaveLength(1);
  });

  it('включение и выключение — только с devices.manage', async () => {
    const item = await device();
    const viewer = await e2e.operator(['devices.view']);

    const res = await viewer.put<ErrorResponse>(`/devices/${item.id}/enabled`, { enabled: false });

    expect(res.status).toBe(403);
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).enabled).toBe(true);
  });

  it('подтверждение замены: из карантина — в новые, запись в журнале, связь с новым терминалом', async () => {
    const item = await device();
    await tick();
    await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });
    fake.setIdentity({ serialNumber: 'DS-REPLACED-0096' });
    await tick();
    expect((await status(item.id)).state).toBe('identityMismatch');

    const viewer = await e2e.operator(['devices.view']);
    expect((await viewer.post(`/devices/${item.id}/confirm-replacement`, {})).status).toBe(403);

    const res = await manager.post<DeviceItem>(`/devices/${item.id}/confirm-replacement`, {});
    expect(res.status).toBe(200);
    expect(res.body.adoptionState).toBe('new');
    const audit = await events(item.id, 'device.replacementConfirmed');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.summary).toBe(`Подтверждена замена терминала устройства ${item.name}`);

    await tick();
    expect((await status(item.id)).state).toBe('online');
    // A new device takes the terminal's identity, as on a first connect.
    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).serialNumber).toBe('DS-REPLACED-0096');
  });

  it('подтверждение замены не в карантине — 409 device.notReplaced, без записи в журнале', async () => {
    const item = await device();

    const res = await manager.post<ErrorResponse>(`/devices/${item.id}/confirm-replacement`, {});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.notReplaced');
    expect(res.body.params).toMatchObject({ deviceId: item.id });
    expect(await events(item.id, 'device.replacementConfirmed')).toHaveLength(0);
  });

  it('подтверждение замены снимает сертификат прежнего терминала: новый подтверждают заново', async () => {
    const item = await device({ scheme: 'https' });
    await e2e.prisma.device.update({
      where: { id: item.id },
      data: { adoptionState: 'replaced', tlsCertificatePem: 'old terminal certificate' },
    });

    await manager.post<DeviceItem>(`/devices/${item.id}/confirm-replacement`, {});
    await tick();

    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).tlsCertificatePem).toBeNull();
    const state = await status(item.id);
    expect(state.state).toBe('unconfigured');
    expect(state.error?.code).toBe('device.certificateNotConfirmed');
    expect(fake.journal).toHaveLength(0);
  });

  it('модель, неизвестная этой версии системы (откат), — связь не держится, к устройству ни одного запроса', async () => {
    const item = await device();
    // The device was added by a newer release: its key is not in this catalog.
    await e2e.prisma.device.update({ where: { id: item.id }, data: { catalogModel: 'vendor.newer-model' } });

    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('unconfigured');
    expect(state.error?.code).toBe('device.modelUnknown');
    expect(fake.journal).toHaveLength(0);
  });

  it('непринятое устройство чужой модели: связь не держится, идентичность не пишется', async () => {
    const item = await device();
    fake.setIdentity({ model: 'DS-K1T671M' });
    try {
      await tick();

      const state = await status(item.id);
      expect(state.state).toBe('unsupported');
      expect(state.error?.code).toBe('device.modelNotSupported');
      expect(state.error?.message).toBe('Модель DS-K1T671M не поддерживается системой');
      const stored = await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } });
      expect(stored.model).toBeNull();
      expect(stored.serialNumber).toBeNull();
      // Only deviceInfo: no capabilities, counters or clock of a terminal the system does not support.
      expect(new Set(paths())).toEqual(new Set(['/ISAPI/System/deviceInfo']));
    } finally {
      fake.setIdentity({ model: 'F-KD-3323PMC' });
    }
  });

  it('принятое устройство модель не сверяет: на связи, расхождение видно в modelCheck', async () => {
    const item = await device();
    await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });
    fake.setIdentity({ model: 'DS-K1T671M' });
    try {
      await tick();

      expect((await status(item.id)).state).toBe('online');
      const res = await manager.get<DeviceItem>(`/devices/${item.id}`);
      expect(res.body.model).toBe('DS-K1T671M');
      expect(res.body.modelCheck).toBe('notSupported');
    } finally {
      fake.setIdentity({ model: 'F-KD-3323PMC' });
    }
  });
});
