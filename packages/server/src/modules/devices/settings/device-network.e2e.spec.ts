import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceNetworkChangeStatus, DeviceNetworkView, DeviceStatus, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEVICE_NETWORK_SETTINGS, DeviceNetworkService, type DeviceNetworkSettings } from './device-network.service';

const MINUTE = 60_000;
const NETWORK_PATH = '/ISAPI/System/Network/interfaces/1/ipAddress';

/**
 * Step 123: the IP change against the fake terminal (stage2 plan, «Смена IP»;
 * acceptance scenario 17 — the address changed from the system, the
 * connection on the new address, the journal entry). A fake and a device per
 * case: each case moves its terminal somewhere else. New addresses are
 * 127.0.0.x — loopback is allowed outside production (DeviceAddressPolicy) —
 * on the fake's own port, so cases never collide.
 */
describe('Смена IP-адреса (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;
  let viewer: E2eClient;
  let managerId: string;
  const fakes: FakeIsapiDevice[] = [];
  const servers: Array<ReturnType<typeof Bun.serve>> = [];

  const connection: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 0,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };
  const network: DeviceNetworkSettings = {
    conflictCheckMs: 500,
    newAddressWaitMs: 500,
    oldAddressWaitMs: 300,
    pollIntervalMs: 50,
  };

  beforeAll(async () => {
    e2e = await createE2eApp('device-network', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connection)
          .overrideProvider(DEVICE_NETWORK_SETTINGS)
          .useValue(network),
    });
    manager = await e2e.operator(['devices.view', 'devices.manage']);
    viewer = await e2e.operator(['devices.view']);
    managerId = (await e2e.prisma.userPermission.findFirstOrThrow({ where: { permission: 'devices.manage' } })).userId;
  });

  afterAll(async () => {
    await e2e?.close();
    for (const fake of fakes) await fake.stop();
    for (const server of servers) await server.stop(true);
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  /** A device on the line with a fake of its own. */
  async function connected(name: string, serialNumber: string): Promise<{ fake: FakeIsapiDevice; deviceId: string }> {
    const fake = startFakeIsapiDevice({ identity: { serialNumber } });
    fakes.push(fake);
    // Poll only: the stream is step 101's.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    const created = await manager.post<DeviceItem>('/devices', { name });
    expect(created.status).toBe(201);
    const deviceId = created.body.id;
    const dto: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: null,
    };
    expect((await manager.put(`/devices/${deviceId}/connection`, dto)).status).toBe(200);
    // The probe stores the identity the move is checked against.
    expect((await manager.post(`/devices/${deviceId}/probe`, {})).status).toBe(200);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    return { fake, deviceId };
  }

  const change = (deviceId: string, host: string) =>
    manager.post<DeviceNetworkChangeStatus & { code?: string; fieldErrors?: Record<string, string> }>(`/devices/${deviceId}/network`, { host });

  const followed = async (deviceId: string): Promise<DeviceNetworkChangeStatus> => {
    await e2e.get(DeviceNetworkService).whenIdle();
    const status = await manager.get<DeviceStatus>(`/devices/${deviceId}/status`);
    return status.body.network!;
  };

  const hostOf = async (deviceId: string) => (await e2e.prisma.device.findUniqueOrThrow({ where: { id: deviceId } })).host;

  const journal = (type: string, deviceId: string) => e2e.prisma.event.findMany({ where: { type, deviceId } });

  const puts = (fake: FakeIsapiDevice) => fake.journal.filter((record) => record.method === 'PUT' && record.path === NETWORK_PATH);

  it('сеть терминала читается для предупреждения о DHCP', async () => {
    const { fake, deviceId } = await connected('Сеть', 'DS-NET-0001');
    const read = await manager.post<DeviceNetworkView>(`/devices/${deviceId}/network/inspect`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ addressingType: 'static', ipAddress: '127.0.0.1', subnetMask: '255.255.255.0', gateway: '192.168.0.1' });

    fake.setAddressingType('dhcp');
    expect((await manager.post<DeviceNetworkView>(`/devices/${deviceId}/network/inspect`)).body.addressingType).toBe('dhcp');
  });

  it('переезд: терминал по новому адресу — адрес в БД, запись в журнале с оператором, связь по новому адресу', async () => {
    const { fake, deviceId } = await connected('Проходная переезда', 'DS-NET-0002');
    fake.setAddressingType('dhcp');

    const res = await change(deviceId, '127.0.0.2');
    expect(res.status).toBe(202);
    // The terminal took the address; the check is already on its way.
    expect(res.body).toMatchObject({ state: 'checkingNew', oldHost: '127.0.0.1', newHost: '127.0.0.2', finishedAt: null });

    const outcome = await followed(deviceId);
    expect(outcome).toMatchObject({ state: 'done', error: null });
    expect(fake.host).toBe('127.0.0.2');
    expect(await hostOf(deviceId)).toBe('127.0.0.2');

    // The whole object went back with the new address, static, the rest as it was.
    const body = new TextDecoder().decode(puts(fake)[0]!.body);
    expect(body).toContain('<ipAddress>127.0.0.2</ipAddress>');
    expect(body).toContain('<addressingType>static</addressingType>');
    expect(body).toContain('<subnetMask>255.255.255.0</subnetMask>');

    const [entry] = await journal('device.networkChanged', deviceId);
    expect(entry?.actorUserId).toBe(managerId);
    expect(entry?.summary).toBe('Адрес устройства Проходная переезда изменён: 127.0.0.1 → 127.0.0.2');

    // The runtime goes to the new address on its next tick; the move was no accident.
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    expect(await journal('device.connectionLost', deviceId)).toHaveLength(0);
  });

  it('«Reboot Required» в ответ — тоже переезд', async () => {
    const { fake, deviceId } = await connected('Перезагрузка', 'DS-NET-0003');
    fake.networkMove = { mode: 'move', rebootRequired: true, delayMs: 50 };
    expect((await change(deviceId, '127.0.0.3')).status).toBe(202);
    expect(await followed(deviceId)).toMatchObject({ state: 'done' });
    expect(await hostOf(deviceId)).toBe('127.0.0.3');
  });

  it('обрыв посреди записи — исход неизвестен, проверка находит терминал по новому адресу', async () => {
    const { fake, deviceId } = await connected('Обрыв', 'DS-NET-0004');
    fake.networkMove = { mode: 'drop', rebootRequired: false, delayMs: 50 };
    expect((await change(deviceId, '127.0.0.4')).status).toBe(202);
    expect(await followed(deviceId)).toMatchObject({ state: 'done' });
    expect(await hostOf(deviceId)).toBe('127.0.0.4');
  });

  it('адрес не применился — терминал на прежнем адресе, в БД ничего не меняется', async () => {
    const { fake, deviceId } = await connected('Не применился', 'DS-NET-0005');
    fake.networkMove = { mode: 'stay', rebootRequired: false, delayMs: 0 };
    expect((await change(deviceId, '127.0.0.5')).status).toBe(202);

    const outcome = await followed(deviceId);
    expect(outcome.state).toBe('failed');
    expect(outcome.error?.code).toBe('device.networkNotApplied');
    expect(outcome.error?.message).toContain('остался на прежнем адресе 127.0.0.1');
    expect(await hostOf(deviceId)).toBe('127.0.0.1');
    expect(await journal('device.networkChanged', deviceId)).toHaveLength(0);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
  });

  it('терминал пропал: пока ждём — потеря связи не пишется, после неудачи — пишется; адрес прежний', async () => {
    const { fake, deviceId } = await connected('Пропал', 'DS-NET-0006');
    fake.networkMove = { mode: 'vanish', rebootRequired: false, delayMs: 0 };
    // Long enough for two supervisor ticks inside the quiet window: on Windows
    // a refused connection takes ~2 s (SYN retries), each tick tries the old address.
    network.newAddressWaitMs = 8_000;
    try {
      expect((await change(deviceId, '127.0.0.6')).status).toBe(202);
    } finally {
      network.newAddressWaitMs = 500;
    }

    // Offline while the change is followed, «потеряна» due at once (lostAuditDelayMs 0) — but the downtime is ours.
    e2e.get(DeviceConnections).poke(deviceId);
    await tick();
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).toBeNull();
    expect(await journal('device.connectionLost', deviceId)).toHaveLength(0);

    const outcome = await followed(deviceId);
    expect(outcome.error?.code).toBe('device.networkLost');
    expect(outcome.error?.message).toContain('укажите его в параметрах подключения');
    expect(await hostOf(deviceId)).toBe('127.0.0.1');

    // The wait is over and the terminal is gone: now it is an accident.
    await tick();
    expect(await journal('device.connectionLost', deviceId)).toHaveLength(1);
  }, 30_000);

  it('по новому адресу отвечает не этот терминал — адрес не принимается', async () => {
    const { fake, deviceId } = await connected('Чужой', 'DS-NET-0007');
    fake.networkMove = { mode: 'vanish', rebootRequired: false, delayMs: 0 };
    expect((await change(deviceId, '127.0.0.7')).status).toBe(202);
    // Something else takes the address after the conflict check.
    servers.push(Bun.serve({ port: fake.port, hostname: '127.0.0.7', fetch: () => new Response('<html></html>') }));

    const outcome = await followed(deviceId);
    expect(outcome.error?.code).toBe('device.networkOtherTerminal');
    expect(await hostOf(deviceId)).toBe('127.0.0.1');
  });

  it('проверка конфликта: на новом адресе кто-то отвечает — отказ, на терминал ничего не уходит', async () => {
    const { fake, deviceId } = await connected('Конфликт', 'DS-NET-0008');
    servers.push(Bun.serve({ port: fake.port, hostname: '127.0.0.8', fetch: () => new Response('') }));
    const res = await change(deviceId, '127.0.0.8');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.networkAddressBusy');
    expect(res.body.fieldErrors?.host).toContain('127.0.0.8');
    expect(puts(fake)).toHaveLength(0);
    expect((await manager.get<DeviceStatus>(`/devices/${deviceId}/status`)).body.network).toBeNull();
  });

  it('адрес другого устройства системы, прежний адрес, не IPv4 — отказ до терминала', async () => {
    const { fake, deviceId } = await connected('Проверки', 'DS-NET-0009');
    const other = await manager.post<DeviceItem>('/devices', { name: 'Соседнее' });
    await e2e.prisma.device.update({ where: { id: other.body.id }, data: { host: '127.0.0.9' } });

    const taken = await change(deviceId, '127.0.0.9');
    expect(taken.status).toBe(409);
    expect(taken.body).toMatchObject({ code: 'device.networkAddressTaken', params: { holderId: other.body.id } });

    const same = await change(deviceId, '127.0.0.1');
    expect(same.status).toBe(422);
    expect(same.body.code).toBe('device.networkSameAddress');

    const v6 = await change(deviceId, '::1');
    expect(v6.status).toBe(422);
    expect(v6.body.code).toBe('device.networkIpVersion');

    const name = await change(deviceId, 'terminal.local');
    expect(name.status).toBe(422);
    expect(name.body.code).toBe('device.addressNotIp');

    expect(puts(fake)).toHaveLength(0);
  });

  it('терминал отказал в записи — ошибка сразу, адрес прежний, хода смены нет', async () => {
    const { fake, deviceId } = await connected('Отказ', 'DS-NET-0010');
    fake.route('PUT', NETWORK_PATH, () => notSupportResponse());
    const res = await change(deviceId, '127.0.0.10');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('device.notSupported');
    expect(await hostOf(deviceId)).toBe('127.0.0.1');
    expect((await manager.get<DeviceStatus>(`/devices/${deviceId}/status`)).body.network).toBeNull();
  });

  it('вторая смена, пока идёт первая, — отказ', async () => {
    const { fake, deviceId } = await connected('Дважды', 'DS-NET-0011');
    fake.networkMove = { mode: 'stay', rebootRequired: false, delayMs: 0 };
    expect((await change(deviceId, '127.0.0.11')).status).toBe(202);
    const second = await change(deviceId, '127.0.0.12');
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('device.networkChangeInProgress');
    await followed(deviceId);
  });

  it('права: только devices.manage; не на связи — device.notOnline', async () => {
    const { fake, deviceId } = await connected('Права', 'DS-NET-0013');
    expect((await viewer.post(`/devices/${deviceId}/network`, { host: '127.0.0.13' })).status).toBe(403);
    expect((await viewer.post(`/devices/${deviceId}/network/inspect`)).status).toBe(403);

    await fake.stop();
    e2e.get(DeviceConnections).poke(deviceId);
    await tick();
    const res = await change(deviceId, '127.0.0.13');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.notOnline');
  });

  it('статус по-прежнему один запрос: смена адреса не мешает списку устройств', async () => {
    const devices = await e2e.get(DevicesRepository).findAll(e2e.prisma);
    const statuses = await manager.get<DeviceStatus[]>('/devices/statuses');
    expect(statuses.body).toHaveLength(devices.length);
  });
});
