import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DoorsCommandResult, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DeviceClients } from '../connection/device-clients';
import {
  DEVICE_CONNECTION_SETTINGS,
  EXPECTED_DOWNTIME_MS,
  type DeviceConnectionSettings,
} from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSupervisor } from '../runtime/device-supervisor';

const MINUTE = 60_000;
const DOOR_PATH = '/ISAPI/AccessControl/RemoteControl/door/1';
const REBOOT_PATH = '/ISAPI/System/reboot';

/**
 * Step 120: door control and reboot against the fake terminal (stage2 plan,
 * «Настройки, сеть, управление дверью»; acceptance scenario 21 — the door
 * opened from the system, the operator in the journal). One device for the file.
 */
describe('Управление дверью и перезагрузка (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let doorman: E2eClient;
  let doormanId: string;
  let deviceId: string;

  const settings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-DOOR-0120' } });
    // Poll only: the stream is step 101's, and an open one would answer for the liveness check.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-control', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(settings),
    });
    manager = await e2e.operator(['devices.view', 'devices.manage']);
    doorman = await e2e.operator(['devices.view', 'devices.control']);
    doormanId = (await e2e.prisma.userPermission.findFirstOrThrow({ where: { permission: 'devices.control' } })).userId;

    const created = await manager.post<DeviceItem>('/devices', { name: 'Проходная двери' });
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
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  async function tick(now?: number): Promise<void> {
    if (now === undefined) await e2e.get(DeviceSupervisor).runOnce();
    else e2e.get(DeviceConnections).maintain(await runtimeDevices(), now);
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  const runtimeDevices = () => e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);

  const journal = (type: string) => e2e.prisma.event.findMany({ where: { type, deviceId }, orderBy: { occurredAt: 'asc' } });

  const sent = (path: string) => fake.journal.filter((record) => record.method === 'PUT' && record.path === path && record.auth === 'ok');

  it('«Открыть дверь» — команда open на терминале, запись в журнале с оператором', async () => {
    fake.clearJournal();
    const res = await doorman.post(`/devices/${deviceId}/door`, { command: 'open' });
    expect(res.status).toBe(204);

    const [put] = sent(DOOR_PATH);
    expect(new TextDecoder().decode(put!.body)).toContain('<cmd>open</cmd>');
    // The terminal's own event of the remote open, as recon saw it (3/0x400).
    expect(fake.events.at(-1)).toMatchObject({ major: 3, minor: 0x400 });

    const [entry] = await journal('device.doorControlled');
    expect(entry?.actorUserId).toBe(doormanId);
    expect(entry?.summary).toBe('Устройство Проходная двери: дверь открыта');
  });

  it('держать открытой → держать закрытой → обычный режим', async () => {
    const before = (await journal('device.doorControlled')).length;
    expect((await doorman.post(`/devices/${deviceId}/door`, { command: 'holdOpen' })).status).toBe(204);
    expect(fake.doorMode).toBe('alwaysOpen');
    expect((await doorman.post(`/devices/${deviceId}/door`, { command: 'holdClosed' })).status).toBe(204);
    expect(fake.doorMode).toBe('alwaysClose');
    expect((await doorman.post(`/devices/${deviceId}/door`, { command: 'normal' })).status).toBe(204);
    expect(fake.doorMode).toBe('normal');

    const summaries = (await journal('device.doorControlled')).slice(before).map((entry) => entry.summary);
    expect(summaries).toEqual([
      'Устройство Проходная двери: дверь оставлена открытой',
      'Устройство Проходная двери: дверь заблокирована закрытой',
      'Устройство Проходная двери: дверь возвращена в обычный режим',
    ]);
  });

  it('без права devices.control — 403, на терминал ничего не уходит', async () => {
    fake.clearJournal();
    expect((await manager.post(`/devices/${deviceId}/door`, { command: 'open' })).status).toBe(403);
    expect(sent(DOOR_PATH)).toHaveLength(0);
  });

  it('неизвестная команда — ошибка валидации', async () => {
    const res = await doorman.post(`/devices/${deviceId}/door`, { command: 'alwaysOpen' });
    expect(res.status).toBe(400);
  });

  it('дверь не ждёт занятую очередь: идёт в резервном слоте, пока основной занят', async () => {
    const device = (await e2e.get(DevicesRepository).findRuntimeDevice(e2e.prisma, deviceId))!;
    const client = e2e.get(DeviceClients).clientOf(device);
    // A slow request in the main slot — as a face capture holds it for 15–20 s.
    fake.inject({ kind: 'delay', ms: 1_500 }, { method: 'GET', path: '/ISAPI/System/deviceInfo', times: 1 });
    let mainDone = false;
    const main = e2e
      .get(DeviceLanes)
      .laneOf(deviceId)
      .run('bulk', ({ signal }) => client.request({ method: 'GET', path: '/ISAPI/System/deviceInfo', signal }))
      .then(() => {
        mainDone = true;
      });

    const res = await doorman.post(`/devices/${deviceId}/door`, { command: 'open' });
    expect(res.status).toBe(204);
    expect(mainDone).toBe(false);
    await main;
  });

  it('отказ терминала — ошибка оператору, в журнал ничего не пишется', async () => {
    const before = (await journal('device.doorControlled')).length;
    const original = fake.routeOf('PUT', DOOR_PATH)!;
    fake.route('PUT', DOOR_PATH, () => notSupportResponse());
    try {
      const res = await doorman.post<{ code: string }>(`/devices/${deviceId}/door`, { command: 'holdClosed' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('device.notSupported');
    } finally {
      fake.route('PUT', DOOR_PATH, original);
    }
    expect(await journal('device.doorControlled')).toHaveLength(before);
  });

  it('все двери (пожар, отбой): команда каждому включённому устройству, недоступное — в итоге по устройству', async () => {
    const second = startFakeIsapiDevice({ identity: { serialNumber: 'DS-DOOR-0121' } });
    second.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    const created = await manager.post<DeviceItem>('/devices', { name: 'Ворота' });
    const gateId = created.body.id;
    try {
      const connection: SaveDeviceConnectionDto = {
        host: '127.0.0.1',
        port: second.port,
        scheme: 'http',
        login: second.credentials.login,
        password: second.credentials.password,
      };
      expect((await manager.put(`/devices/${gateId}/connection`, connection)).status).toBe(200);
      await tick();
      expect(e2e.get(DeviceConnections).onlineSince(gateId)).not.toBeNull();
      // Ворота пропали со связи, а сервер ещё не заметил: команда до них не дойдёт.
      await second.stop();

      expect((await manager.post('/devices/doors', { command: 'holdOpen' })).status).toBe(403);

      const fire = await doorman.post<DoorsCommandResult>('/devices/doors', { command: 'holdOpen' });
      expect(fire.status).toBe(200);
      expect(fake.doorMode).toBe('alwaysOpen');
      const byName = new Map(fire.body.results.map((result) => [result.name, result]));
      expect(byName.get('Проходная двери')?.error).toBeNull();
      expect(byName.get('Ворота')?.error?.code).toStartWith('device.');

      const normal = await doorman.post<DoorsCommandResult>('/devices/doors', { command: 'normal' });
      expect(normal.status).toBe(200);
      expect(fake.doorMode).toBe('normal');
    } finally {
      await second.stop();
      await e2e.prisma.device.update({ where: { id: gateId }, data: { enabled: false } });
    }
  });

  it('устройство в карантине — команда не уходит на терминал', async () => {
    fake.clearJournal();
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'replaced' } });
    try {
      const res = await doorman.post<{ code: string }>(`/devices/${deviceId}/door`, { command: 'open' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('device.quarantined');
    } finally {
      await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'new' } });
    }
    expect(sent(DOOR_PATH)).toHaveLength(0);
  });

  it('устройство без подключения — device.notConfigured', async () => {
    const bare = await manager.post<DeviceItem>('/devices', { name: 'Ненастроенное' });
    const res = await doorman.post<{ code: string }>(`/devices/${bare.body.id}/door`, { command: 'open' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.notConfigured');
  });

  it('перезагрузка — только devices.manage', async () => {
    expect((await doorman.post(`/devices/${deviceId}/reboot`)).status).toBe(403);
    expect(fake.rebootCount).toBe(0);
  });

  it('перезагрузка: запись в журнале, потеря связи на время перезагрузки не пишется', async () => {
    const res = await manager.post(`/devices/${deviceId}/reboot`);
    expect(res.status).toBe(204);
    expect(fake.rebootCount).toBe(1);
    const [rebooted] = await journal('device.rebooted');
    expect(rebooted?.summary).toBe('Устройство Проходная двери перезагружено');

    // The terminal goes down; the next liveness check finds it off the line.
    settings.lostAuditDelayMs = 0;
    fake.inject({ kind: 'busy' });
    try {
      e2e.get(DeviceConnections).poke(deviceId);
      await tick();
      expect(e2e.get(DeviceConnections).onlineSince(deviceId)).toBeNull();
      await tick();
      expect(await journal('device.connectionLost')).toHaveLength(0);

      // Still down past the window — now it is an accident.
      await tick(Date.now() + EXPECTED_DOWNTIME_MS + 1_000);
      expect(await journal('device.connectionLost')).toHaveLength(1);
    } finally {
      fake.clearFaults();
      settings.lostAuditDelayMs = 60 * MINUTE;
    }
    e2e.get(DeviceConnections).poke(deviceId);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
  });

  it('устройство не на связи — device.notOnline', async () => {
    fake.inject({ kind: 'busy' });
    try {
      e2e.get(DeviceConnections).poke(deviceId);
      await tick();
      const res = await doorman.post<{ code: string }>(`/devices/${deviceId}/door`, { command: 'open' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('device.notOnline');
    } finally {
      fake.clearFaults();
    }
  });
});
