import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceProbeResult, DeviceStatus, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceLanes } from './device-lanes';
import { DeviceSupervisor } from './device-supervisor';

/**
 * Supervisor and lanes inside the application (step 93): the device list of a
 * tick against a real database, and the operator's probe queued in the same
 * lane as background work. The timer is off (DEVICE_WORKERS_ENABLED=false in
 * tests) — the test calls runOnce() itself. The connection state machine the
 * tick drives has its own file (device-connections.e2e.spec.ts).
 */
describe('Супервизор устройств (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;

  beforeAll(async () => {
    fake = startFakeIsapiDevice();
    e2e = await createE2eApp('device-supervisor');
    manager = await e2e.operator(['devices.manage']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  function connection(): SaveDeviceConnectionDto {
    return {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: 'in',
    };
  }

  let counter = 0;
  async function createDevice(connect: boolean): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Супервизор ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    if (!connect) return created.body;
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection());
    expect(res.status).toBe(200);
    return res.body;
  }

  it('тик берёт в работу только включённые и настроенные устройства', async () => {
    const configured = await createDevice(true);
    const unconfigured = await createDevice(false);
    const disabled = await createDevice(true);
    await e2e.prisma.device.update({ where: { id: disabled.id }, data: { enabled: false } });

    const tick = await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();

    expect(tick.kind).toBe('ran');
    const ids = tick.kind === 'ran' ? tick.deviceIds : [];
    expect(ids).toContain(configured.id);
    expect(ids).not.toContain(unconfigured.id);
    expect(ids).not.toContain(disabled.id);
    // Step 94: the tick connects the configured device — and only it.
    const status = await manager.get<DeviceStatus>(`/devices/${configured.id}/status`);
    expect(status.body.state).toBe('online');
    expect((await manager.get<DeviceStatus>(`/devices/${disabled.id}/status`)).body.state).toBe('disabled');
    expect((await manager.get<DeviceStatus>(`/devices/${unconfigured.id}/status`)).body.state).toBe('unconfigured');
  });

  it('проверка связи ждёт запрос устройства, который уже в полёте, — одна очередь на устройство', async () => {
    const device = await createDevice(true);
    await e2e.get(DeviceConnections).whenIdle();
    // The fake is one terminal, and the tick above gave its serial number to
    // the first device: this one connects it afresh.
    await e2e.prisma.device.updateMany({ data: { serialNumber: null } });
    fake.clearJournal();

    let release!: () => void;
    const occupied = e2e
      .get(DeviceLanes)
      .laneOf(device.id)
      .run('bulk', () => new Promise<void>((resolve) => (release = resolve)));

    const probe = manager.post<DeviceProbeResult>(`/devices/${device.id}/probe`, {});
    await Bun.sleep(200);
    // The slot is taken: the probe has not sent a single request yet.
    expect(fake.journal).toHaveLength(0);

    release();
    await occupied;
    const res = await probe;
    expect(res.status).toBe(200);
    expect(res.body.outcome).toBe('connected');
    expect(fake.journal.length).toBeGreaterThan(0);
  });
});
