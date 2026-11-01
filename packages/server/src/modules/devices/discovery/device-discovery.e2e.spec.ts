import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceDiscoveryResult, DeviceItem } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { loopbackSadpTransport, startFakeSadpResponder, type FakeSadpResponder } from '../../../testing/fake-sadp-responder';
import { DEVICE_DISCOVERY_SETTINGS, type DeviceDiscoverySettings } from './device-discovery.settings';
import { DgramSadpTransport, SADP_TRANSPORT, type SadpTransport } from './isapi/sadp-transport';
import { SERVER_NETWORKS } from './server-networks';

const settings: DeviceDiscoverySettings = { windowMs: 300, resultTtlMs: 1_500, maxDevices: 512, maxReplyBytes: 16_384 };

/** Step 222: the search against a fake segment on loopback (ADR-0044, п. 1–3). */
describe('Поиск устройств в своей подсети (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeSadpResponder;
  let manager: E2eClient;
  /** What the app's SADP_TRANSPORT does now: the fake on loopback, or a server without interfaces. */
  let transport: SadpTransport;

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const search = () => manager.post<DeviceDiscoveryResult>('/devices/discovery/search', {});

  beforeAll(async () => {
    fake = await startFakeSadpResponder({
      devices: [
        { serialNumber: 'DISC-IN-SYSTEM-0001', macAddress: '02:00:00:00:10:01', host: '192.168.10.11' },
        // Serial number empty in the answer — matched by MAC (stored lower-case in the system).
        { serialNumber: '', macAddress: '02:00:00:00:10:02', host: '192.168.10.12' },
        { serialNumber: 'DISC-OUTSIDE-0003', macAddress: '02:00:00:00:10:03', host: '203.0.113.7' },
        { serialNumber: 'DISC-UNSUPPORTED-04', macAddress: '02:00:00:00:10:04', host: '192.168.10.5', model: 'DS-K1T671M' },
        { serialNumber: 'DISC-NOT-ACTIVE-0005', macAddress: '02:00:00:00:10:05', host: '192.168.10.20', activated: false },
        { serialNumber: 'DISC-NEW-0006', macAddress: '02:00:00:00:10:06', host: '192.168.10.30', httpPort: 8080 },
      ],
    });
    transport = loopbackSadpTransport(fake.port);
    e2e = await createE2eApp('device-discovery', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_DISCOVERY_SETTINGS)
          .useValue(settings)
          .overrideProvider(SADP_TRANSPORT)
          .useValue({ exchange: (...args: Parameters<SadpTransport['exchange']>) => transport.exchange(...args) })
          .overrideProvider(SERVER_NETWORKS)
          .useValue(() => [{ address: '192.168.10.0', prefix: 24, family: 'ipv4' }]),
    });
    manager = await e2e.operator(['devices.view', 'devices.manage']);

    for (const [name, identity] of [
      ['Проходная поиска', { serialNumber: 'DISC-IN-SYSTEM-0001', macAddress: '02:00:00:00:99:99' }],
      ['Склад поиска', { serialNumber: null, macAddress: '02:00:00:00:10:02'.toLowerCase() }],
    ] as const) {
      const created = await manager.post<DeviceItem>('/devices', { name });
      expect(created.status).toBe(201);
      await e2e.prisma.device.update({ where: { id: created.body.id }, data: identity });
    }
  }, 60_000);

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  it('находит терминалы и сверяет их с системой, справочником и сетями', async () => {
    const res = await search();
    expect(res.status).toBe(200);
    expect(res.body.devices.map((device) => device.host)).toEqual([
      // Новые, поддерживаемые, активированные — по адресу (числом, не строкой).
      '192.168.10.30',
      '203.0.113.7',
      // Неактивированный.
      '192.168.10.20',
      // Уже в системе.
      '192.168.10.11',
      '192.168.10.12',
      // Не поддерживается — последним.
      '192.168.10.5',
    ]);
    const at = (host: string) => res.body.devices.find((device) => device.host === host)!;
    expect(at('192.168.10.30')).toEqual({
      driver: 'isapi',
      macAddress: '02:00:00:00:10:06',
      serialNumber: 'DISC-NEW-0006',
      model: 'F-KD-3323PMC',
      catalogModel: 'iflow.f-kd-3323pmc',
      firmwareVersion: 'V4.48.40 build 260629',
      host: '192.168.10.30',
      mask: '255.255.255.0',
      gateway: '192.168.0.1',
      httpPort: 8080,
      activated: true,
      addressAllowed: true,
      sameSubnet: true,
      inSystem: null,
      retired: null,
    });
    expect(at('192.168.10.11').inSystem?.name).toBe('Проходная поиска');
    expect(at('192.168.10.12')).toMatchObject({ serialNumber: null, inSystem: { name: 'Склад поиска' } });
    expect(at('203.0.113.7')).toMatchObject({ addressAllowed: false, sameSubnet: false });
    expect(at('192.168.10.20').activated).toBe(false);
    expect(at('192.168.10.5')).toMatchObject({ model: 'DS-K1T671M', catalogModel: null });
  });

  it('один поиск на сервер: одновременные запросы и повтор в пределах 10 с — одна рассылка', async () => {
    await sleep(settings.resultTtlMs + 50);
    const before = fake.probes;
    const [first, second] = await Promise.all([search(), search()]);
    expect(first.body).toEqual(second.body);
    const again = await search();
    expect(again.body.searchedAt).toBe(first.body.searchedAt);
    expect(fake.probes - before).toBe(1);

    await sleep(settings.resultTtlMs + 50);
    const fresh = await search();
    expect(fresh.body.searchedAt).not.toBe(first.body.searchedAt);
    expect(fake.probes - before).toBe(2);
  });

  it('у сервера нет сетевых интерфейсов — 503 device.discoveryUnavailable, без кэша ошибки', async () => {
    await sleep(settings.resultTtlMs + 50);
    transport = new DgramSadpTransport({ interfaces: () => [], targets: () => [], maxReplies: 10, maxReplyBytes: 16_384 });
    const failed = await search();
    expect(failed.status).toBe(503);
    expect(failed.body).toMatchObject({ code: 'device.discoveryUnavailable' });

    transport = loopbackSadpTransport(fake.port);
    expect((await search()).status).toBe(200);
  });

  it('удалённое устройство с тем же серийным — «был в системе» с названием и датой; снова в системе — inSystem, retired: null', async () => {
    const created = await manager.post<DeviceItem>('/devices', { name: 'Старый склад поиска' });
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { serialNumber: 'DISC-NEW-0006' } });
    expect((await manager.delete(`/devices/${created.body.id}`)).status).toBe(204);

    await sleep(settings.resultTtlMs + 50);
    const found = (await search()).body.devices.find((device) => device.serialNumber === 'DISC-NEW-0006')!;
    expect(found.inSystem).toBeNull();
    expect(found.retired?.name).toBe('Старый склад поиска');
    expect(Math.abs(Date.parse(found.retired!.deletedAt) - Date.now())).toBeLessThan(60_000);

    const again = await manager.post<DeviceItem>('/devices', { name: 'Склад поиска снова' });
    await e2e.prisma.device.update({ where: { id: again.body.id }, data: { serialNumber: 'DISC-NEW-0006' } });
    await sleep(settings.resultTtlMs + 50);
    const back = (await search()).body.devices.find((device) => device.serialNumber === 'DISC-NEW-0006')!;
    expect(back.inSystem?.name).toBe('Склад поиска снова');
    expect(back.retired).toBeNull();
  });

  it('без devices.manage — 403', async () => {
    const viewer = await e2e.operator(['devices.view']);
    expect((await viewer.post('/devices/discovery/search', {})).status).toBe(403);
  });
});
