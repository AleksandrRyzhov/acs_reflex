import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { FakeIsapiFleet } from '../../../testing/fake-isapi-fleet';
import { DEVICE_CONNECTION_SETTINGS } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceEventStreams } from './device-event-streams';
import { DeviceEvents } from './device-events';

const MINUTE = 60_000;

/**
 * Step 119 [GATE]: the upper end of the scale — 40 terminals, each with its
 * event stream open, and passages at 50 events/s over all of them (stage2
 * plan, «Сквозные сценарии приёмки», «Нагрузка»; figures — ADR-0019,
 * «Нагрузка»). The process memory is measured with the terminals in a
 * process of their own (FakeIsapiFleet). Production timings of the intake:
 * the stream signals, the search by cursor writes.
 */
describe('40 устройств с потоками событий (e2e, load)', () => {
  const DEVICES = 40;
  /** 50 events/s: one per terminal every 800 ms. */
  const BATCH_EVERY_MS = 800;
  const DURATION_MS = 20_000;
  /** Plan, scenario 11: a passage is in the journal in < 2 s. */
  const DRAIN_LIMIT_MS = 2_000;

  let e2e: E2eApp;
  let fleet: FakeIsapiFleet;
  let manager: E2eClient;
  const deviceIds: string[] = [];

  beforeAll(async () => {
    fleet = await FakeIsapiFleet.start(DEVICES);
    await fleet.allowStreams();
    e2e = await createE2eApp('device-fleet-load', {
      durable: true,
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue({ backoffInitialMs: 0, backoffMaxMs: 0, lostAuditDelayMs: 60 * MINUTE, livenessIntervalMs: 60 * MINUTE, offlineGraceMs: 0 }),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
    for (let i = 0; i < DEVICES; i += 1) {
      const created = await manager.post<DeviceItem>('/devices', { name: `Проходная ${i + 1}` });
      expect(created.status).toBe(201);
      const device = fleet.devices[i]!;
      const connection = { host: '127.0.0.1', port: device.port, scheme: 'http', login: device.login, password: device.password };
      expect((await manager.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
      deviceIds.push(created.body.id);
    }
    await tick();
    await e2e.prisma.device.updateMany({ data: { adoptionState: 'adopted' } });
    await tick();
    const streams = e2e.get(DeviceEventStreams);
    const deadline = performance.now() + 30_000;
    while (!deviceIds.every((id) => streams.statusOf(id).state === 'live')) {
      if (performance.now() > deadline) throw new Error('Streams did not open');
      await Bun.sleep(50);
    }
  }, 120_000);

  afterAll(async () => {
    // Closing the app cuts the streams: a fetch left reading one would hang bun test.
    await e2e?.close();
    await fleet?.stop();
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  it(`приём 50 событий/с с ${DEVICES} устройств: всё записано без дублей, память процесса`, async () => {
    expect(await fleet.subscriptions()).toBe(DEVICES);
    const idle = process.memoryUsage();
    let peakRss = idle.rss;
    let peakHeap = idle.heapUsed;
    const sampling = setInterval(() => {
      const memory = process.memoryUsage();
      peakRss = Math.max(peakRss, memory.rss);
      peakHeap = Math.max(peakHeap, memory.heapUsed);
    }, 250);

    const before = await e2e.prisma.event.count({ where: { type: null } });
    let sent = 0;
    const started = performance.now();
    while (performance.now() - started < DURATION_MS) {
      await fleet.addEvents(1);
      sent += DEVICES;
      await Bun.sleep(BATCH_EVERY_MS);
    }
    const lastSentAt = performance.now() - BATCH_EVERY_MS;
    let stored = 0;
    for (;;) {
      stored = (await e2e.prisma.event.count({ where: { type: null } })) - before;
      if (stored >= sent || performance.now() - lastSentAt > 10_000) break;
      await Bun.sleep(20);
    }
    const drainMs = performance.now() - lastSentAt;
    clearInterval(sampling);

    const rate = sent / ((lastSentAt - started) / 1000 + BATCH_EVERY_MS / 1000);
    const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} МБ`;
    console.log(
      [
        `5. ${DEVICES} устройств, потоки открыты: ${await fleet.subscriptions()}`,
        `   отправлено ${sent} событий (${rate.toFixed(0)}/с), записано ${stored}; последняя пачка записана через ${drainMs.toFixed(0)} мс`,
        `   память: в покое RSS ${mb(idle.rss)}, heap ${mb(idle.heapUsed)}; под приёмом — RSS до ${mb(peakRss)}, heap до ${mb(peakHeap)}`,
      ].join('\n'),
    );
    // PK (device, serialNo, time) — a duplicate cannot be stored; «no losses» is the count.
    expect(stored).toBe(sent);
    expect(drainMs).toBeLessThanOrEqual(DRAIN_LIMIT_MS);
    expect(await fleet.subscriptions()).toBe(DEVICES);
  }, 120_000);
});
