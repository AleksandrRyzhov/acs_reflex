import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceStatus, ErrorResponse, SaveDeviceConnectionDto, ServerClockStatus } from '@reflex/shared';
import { AppConfigService } from '../../../config/app-config.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { AuditWriter } from '../../audit/audit.writer';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { PrismaService } from '../../../database/prisma.service';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { formatDeviceTimeZone } from '../isapi/time';
import { CLOCK_TRUST_PROBE, ClockTrust, type ClockTrustProbe } from './clock-trust';
import {
  DEFAULT_DEVICE_CLOCK_SETTINGS,
  DEVICE_CLOCK_SETTINGS,
  SERVER_CLOCK,
  type DeviceClockSettings,
  type ServerClock,
} from './device-clocks';
import { DeviceSupervisor } from './device-supervisor';

const MINUTE = 60_000;

/**
 * Device clocks against the fake terminal (step 97; stage2 plan, «Время»;
 * acceptance scenario 18). DEVICE_CLOCK_TRUST is `auto` here (the other e2e
 * files force `trusted`), the host's timesync and boot id come from a probe
 * the test controls, and the server's offset is moved through SERVER_CLOCK.
 *
 * The tests are ordered: the clock is untrusted until the operator confirms
 * it, and the confirmation (boot `boot-1`) holds for the rest of the file.
 */
describe('Часы устройств (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let viewer: E2eClient;
  const probe = { synchronized: false, boot: 'boot-1' as string | null };
  const clockTrustProbe: ClockTrustProbe = {
    isSynchronized: () => probe.synchronized,
    bootId: () => probe.boot,
  };
  let serverOffset = 0;
  const serverClock: ServerClock = { now: () => Date.now(), utcOffsetMinutes: () => serverOffset };
  const clockSettings: DeviceClockSettings = { ...DEFAULT_DEVICE_CLOCK_SETTINGS };
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    // Liveness far away: a tick of an online device does only what the clock asks.
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice();
    e2e = await createE2eApp('device-clocks', {
      config: { deviceClockTrust: 'auto' },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(CLOCK_TRUST_PROBE)
          .useValue(clockTrustProbe)
          .overrideProvider(SERVER_CLOCK)
          .useValue(serverClock)
          .overrideProvider(DEVICE_CLOCK_SETTINGS)
          .useValue(clockSettings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
    viewer = await e2e.operator(['devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearJournal();
    fake.clearFaults();
    serverOffset = 0;
    Object.assign(clockSettings, DEFAULT_DEVICE_CLOCK_SETTINGS);
    fake.setClock({ skewMs: 0, timeZone: formatDeviceTimeZone(0), timeMode: 'manual' });
    // The fake is one terminal: devices of earlier tests leave the runtime.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
  }

  let counter = 0;
  async function device(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Часы ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: null,
    };
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function status(deviceId: string): Promise<DeviceStatus> {
    const res = await manager.get<DeviceStatus>(`/devices/${deviceId}/status`);
    expect(res.status).toBe(200);
    return res.body;
  }

  async function serverClockStatus(): Promise<ServerClockStatus> {
    const res = await viewer.get<ServerClockStatus>('/devices/clock');
    expect(res.status).toBe(200);
    return res.body;
  }

  const timeWrites = () => fake.journal.filter((r) => r.method === 'PUT' && r.path === '/ISAPI/System/time');
  const timeReads = () => fake.journal.filter((r) => r.method === 'GET' && r.path === '/ISAPI/System/time');
  const corrections = (deviceId: string) => e2e.prisma.event.findMany({ where: { deviceId, type: 'device.clockCorrected' } });

  it('часам сервера нет доверия — время терминалу не выставляется, расхождение видно', async () => {
    fake.setClock({ skewMs: 10 * MINUTE });
    const item = await device();

    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('online');
    expect(state.clock).toMatchObject({ outcome: 'untrusted', timeMode: 'manual', utcOffsetMinutes: 0, error: null });
    expect(Math.abs(state.clock!.skewMs! - 10 * MINUTE)).toBeLessThan(2_000);
    expect(timeWrites()).toHaveLength(0);
    expect(Math.abs(fake.clock.skewMs - 10 * MINUTE)).toBeLessThan(1);
  });

  it('медиана расхождения больше 2 мин — «похоже, неверно время сервера»; health — только признаки', async () => {
    fake.setClock({ skewMs: -5 * MINUTE });
    await device();
    await tick();

    const clock = await serverClockStatus();
    expect(clock).toMatchObject({ trusted: false, source: null, canConfirm: true, suspect: true, utcOffsetMinutes: 0 });
    expect(Math.abs(clock.devicesMedianSkewMs! + 5 * MINUTE)).toBeLessThan(2_000);

    const health = await e2e.anonymous().get<{ clock: unknown }>('/health');
    expect(health.status).toBe(200);
    expect(health.body.clock).toEqual({ trusted: false, suspect: true });
  });

  it('DEVICE_CLOCK_TRUST=never — подтверждение оператора не действует', async () => {
    const config = e2e.get(AppConfigService) as { deviceClockTrust: string };
    config.deviceClockTrust = 'never';
    try {
      expect(await serverClockStatus()).toMatchObject({ trusted: false, source: 'forced', canConfirm: false });
      const res = await manager.post<ErrorResponse>('/devices/clock/confirm', {});
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('device.clockTrustForced');
      expect(await e2e.prisma.event.count({ where: { type: 'system.clockConfirmed' } })).toBe(0);
    } finally {
      config.deviceClockTrust = 'auto';
    }
  });

  it('подтверждение — только с devices.manage', async () => {
    const res = await viewer.post('/devices/clock/confirm', {});
    expect(res.status).toBe(403);
    expect((await serverClockStatus()).trusted).toBe(false);
  });

  it('оператор подтвердил время: журнал, загрузка ОС в БД, терминалы выставляются на следующем тике', async () => {
    fake.setClock({ skewMs: 10 * MINUTE });
    const item = await device();
    await tick();
    expect(timeWrites()).toHaveLength(0);

    const res = await manager.post<ServerClockStatus>('/devices/clock/confirm', {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ trusted: true, source: 'operator', canConfirm: false });

    const confirmed = await e2e.prisma.event.findMany({ where: { type: 'system.clockConfirmed' } });
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]!.actorUserId).not.toBeNull();
    expect(confirmed[0]!.summary).toContain('(UTC+00:00)');
    expect(await e2e.prisma.serverClockConfirmation.findUnique({ where: { id: 1 } })).toMatchObject({ bootId: 'boot-1' });

    // No waiting for the hour: the confirmation makes every terminal due.
    await tick();

    expect(timeWrites()).toHaveLength(1);
    expect(Math.abs(fake.clock.skewMs)).toBeLessThan(1_500);
    const state = await status(item.id);
    expect(state.clock).toMatchObject({ outcome: 'corrected', error: null });
    expect(state.clock!.correctedAt).not.toBeNull();
    // A correction over a minute is journaled, with the size and the direction.
    const journal = await corrections(item.id);
    expect(journal).toHaveLength(1);
    // Whole seconds on the terminal: «10 мин» or «9 мин 59 с», never a different minute.
    expect(journal[0]!.summary).toMatch(/поправлены на (10 мин|9 мин 59 с)/);
    expect(journal[0]!.summary).toContain('спешили');
    expect((await serverClockStatus()).suspect).toBe(false);
  });

  it('подтверждение действует только в ту загрузку ОС, в которую сделано', async () => {
    const make = (bootId: string | null) =>
      new ClockTrust(
        e2e.get(AppConfigService),
        e2e.get(PrismaService),
        e2e.get(DevicesRepository),
        e2e.get(AuditWriter),
        e2e.get(DomainEventsService),
        e2e.get<OutboxPoker>(OUTBOX_POKER),
        { isSynchronized: () => false, bootId: () => bootId },
      );
    const sameBoot = make('boot-1');
    await sameBoot.onModuleInit();
    expect(sameBoot.state()).toEqual({ trusted: true, source: 'operator', canConfirm: false });

    const rebooted = make('boot-2');
    await rebooted.onModuleInit();
    expect(rebooted.state()).toEqual({ trusted: false, source: null, canConfirm: true });
  });

  it('при подключении: расхождение до 3 с не трогаем, больше — выставляем; поправка до минуты — без журнала', async () => {
    fake.setClock({ skewMs: 1_500 });
    const quiet = await device();
    await tick();
    expect((await status(quiet.id)).clock?.outcome).toBe('inSync');
    expect(timeWrites()).toHaveLength(0);

    await e2e.prisma.device.update({ where: { id: quiet.id }, data: { enabled: false, serialNumber: null } });
    fake.setClock({ skewMs: -20_000 });
    const behind = await device();
    await tick();

    expect(timeWrites()).toHaveLength(1);
    expect((await status(behind.id)).clock?.outcome).toBe('corrected');
    expect(Math.abs(fake.clock.skewMs)).toBeLessThan(1_500);
    expect(await corrections(behind.id)).toHaveLength(0);
  });

  it('верное время, но чужой пояс или летнее время — выставляется фиксированное смещение сервера', async () => {
    serverOffset = 180;
    fake.setClock({ timeZone: 'CST-3:00:00DST01:00:00,M3.5.0/02:00:00,M10.5.0/03:00:00' });
    await device();
    await tick();

    expect(timeWrites()).toHaveLength(1);
    expect(fake.clock.timeZone).toBe('CST-3:00:00');
    expect(fake.clock.timeMode).toBe('manual');
  });

  it('раз в час и при смене смещения сервера — проверка без ожидания переподключения', async () => {
    const item = await device();
    await tick();
    expect((await status(item.id)).clock?.outcome).toBe('inSync');
    fake.clearJournal();

    // Online, nothing due: the tick does not touch the terminal.
    await tick();
    expect(timeReads()).toHaveLength(0);

    // The site's offset changed (the server's zone was fixed): set at once.
    // The interval is zeroed here: the next check is scheduled by this one.
    clockSettings.checkIntervalMs = 0;
    serverOffset = 180;
    await tick();
    expect(timeWrites()).toHaveLength(1);
    expect(fake.clock.timeZone).toBe('CST-3:00:00');
    fake.clearJournal();

    // The hour has passed.
    fake.setClock({ skewMs: 30_000 });
    await tick();
    expect(timeReads()).toHaveLength(1);
    expect(timeWrites()).toHaveLength(1);
    expect(Math.abs(fake.clock.skewMs)).toBeLessThan(1_500);
  });

  it('терминал не принял время — ошибка в блоке времени, связь не рвётся', async () => {
    fake.setClock({ skewMs: 30_000 });
    fake.route(
      'PUT',
      '/ISAPI/System/time',
      () =>
        new Response(
          '<?xml version="1.0" encoding="UTF-8"?><ResponseStatus><statusCode>6</statusCode><statusString>Invalid Content</statusString><subStatusCode>badXmlContent</subStatusCode></ResponseStatus>',
          { status: 400, headers: { 'Content-Type': 'application/xml' } },
        ),
    );
    const item = await device();
    await tick();

    const state = await status(item.id);
    expect(state.state).toBe('online');
    expect(state.clock).toMatchObject({ outcome: 'failed', error: { code: 'device.rejected' } });
    expect(state.clock!.error!.message).toContain('badXmlContent');
  });
});
