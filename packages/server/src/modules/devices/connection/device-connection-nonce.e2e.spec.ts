import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceStatus } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from './device-connection.constants';
import { DeviceConnections } from './device-connections';

/**
 * A terminal that expires every nonce at once (step 94, ADR-0012: `authExpired`).
 * Its own file: the nonce lifetime is an option of the fake, one fake per file.
 */
describe('Связь с устройством: просроченный nonce (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  const settings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60_000,
    livenessIntervalMs: 0,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    // Every signed request comes back 401 WITHOUT a challenge — the terminal's
    // "nonce expired" (ADR-0011, п. 1), never "wrong password".
    fake = startFakeIsapiDevice({ nonceTtlMs: -1 });
    e2e = await createE2eApp('device-connection-nonce', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(settings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  it('authExpired — обычная пауза и повтор, а не «неверный пароль»: флаг не пишется, связь не останавливается', async () => {
    const created = await manager.post<DeviceItem>('/devices', { name: 'Истекающий nonce' });
    await manager.put(`/devices/${created.body.id}/connection`, {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: null,
    });

    for (let i = 0; i < 2; i++) {
      await e2e.get(DeviceSupervisor).runOnce();
      await e2e.get(DeviceConnections).whenIdle();
    }

    const status = (await manager.get<DeviceStatus>(`/devices/${created.body.id}/status`)).body;
    expect(status.state).toBe('offline');
    expect(status.error?.code).toBe('device.busy');
    expect(fake.failures).toBe(0);
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(row.authFailedAt).toBeNull();
    expect(await e2e.prisma.event.count({ where: { deviceId: created.body.id, type: 'device.authFailed' } })).toBe(0);
    // Both ticks reached the terminal: nothing was stopped.
    const signed = fake.journal.filter((record) => record.auth === 'expiredNonce');
    expect(signed.length).toBeGreaterThanOrEqual(6);
  });
});
