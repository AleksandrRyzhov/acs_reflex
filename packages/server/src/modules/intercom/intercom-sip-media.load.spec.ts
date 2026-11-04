import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type CurrentUser,
  type DeviceItem,
  type IncomingCallView,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { startFakeSipTerminal, type FakeSipCall, type FakeSipTerminal } from '../../testing/fake-sip-terminal';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { SseHub } from '../sse/sse.hub';
import { INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './calls/intercom-call.settings';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipDiagnostics } from './sip/sip-diagnostics';
import { SipStation } from './sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from './talk/intercom-talk.settings';

const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';
const HOSTS = ['127.0.0.1', '127.0.0.2', '127.0.0.3', '127.0.0.4'] as const;
/** Медиана задержки кадра до байтов потока. Замер 2026-11-04: 0.3 мс (фейк в том же процессе). */
const FRAME_MS = 50;
/** Доля одного ядра на 4 вызова, сервер и фейк вместе. Замер 2026-11-04: 0.10 и 0.16. */
const CPU_CORES = 1;

const TALK: IntercomTalkSettings = { ...DEFAULT_INTERCOM_TALK_SETTINGS, silenceMs: 60_000, tickMs: 200 };
const CALLS: IntercomCallSettings = { ringTimeoutMs: 30_000, admitDelayMs: 0 };

/**
 * Шаг 216: 4 одновременных SIP-вызова, 25 к/с, кадры по 5 КБ. Сервер не
 * декодирует. Файл идёт вне `bun run test` (`test:load`, база с диском).
 */
describe('Четыре SIP-вызова: процессор и задержка кадра (load)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let annaId: string;
  const isapi: FakeIsapiDevice[] = [];
  const terminals: FakeSipTerminal[] = [];
  const deviceIds: string[] = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * 60_000,
    livenessIntervalMs: 60 * 60_000,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    e2e = await createE2eApp('intercom-sip-media-load', {
      durable: true,
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue(TALK)
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue(CALLS),
    });
    admin = await e2e.operator(['devices.manage', 'intercom.manage']);
    anna = await e2e.operator();
    annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;
    for (let index = 0; index < HOSTS.length; index++) {
      const host = HOSTS[index]!;
      const fake = startFakeIsapiDevice({
        credentials: CREDENTIALS,
        identity: { serialNumber: `DS-LOAD-0216-${index}` },
        host,
      });
      fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
      isapi.push(fake);
      const created = await admin.post<DeviceItem>('/devices', { name: `Дверь ${index + 1}` });
      expect(created.status).toBe(201);
      const deviceId = created.body.id;
      deviceIds.push(deviceId);
      expect(
        (await admin.put(`/devices/${deviceId}/connection`, { host, port: fake.port, scheme: 'http', ...CREDENTIALS })).status,
      ).toBe(200);
      await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
      await e2e.get(SipAccountsRepository).create(e2e.prisma, deviceId, `rx${216101 + index}`, SIP_PASSWORD);
      await e2e.get(SipDiagnostics).accountReady(deviceId);
      await e2e.get(SipStation).settled();
      terminals.push(
        await startFakeSipTerminal({
          station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
          username: `rx${216101 + index}`,
          password: SIP_PASSWORD,
          localAddress: host,
          rtpFrameBytes: 5_000,
          rtpGopLength: 25,
        }),
      );
    }
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    for (const deviceId of deviceIds) expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    expect(
      (await admin.post('/intercom/numbers', {
        number: '5',
        name: 'Начальник',
        canOpenDoor: false,
        allTerminals: true,
        recipientIds: [annaId],
      })).status,
    ).toBe(201);
  });

  afterAll(async () => {
    for (const terminal of terminals) await terminal.close();
    await e2e?.close();
    for (const fake of isapi) await fake.stop();
  });

  it('четыре вызова: медиана кадра и процессор в пределах порога', async () => {
    const response = await anna.raw('/sse');
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const reader = response.body.getReader();
    const pump = (async () => {
      try {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {
        // закрыл клиент
      }
    })();
    await until(() => e2e.get(SseHub).connectionsOf(annaId).length > 0);

    const legs = new Map<string, FakeSipCall>();
    for (let index = 0; index < terminals.length; index++) {
      const sip = await terminals[index]!.dial('5');
      legs.set(deviceIds[index]!, sip);
      await sip.waitFor(180, 5_000);
    }
    const mine = await anna.get<IncomingCallView[]>('/intercom/calls/mine');
    expect(mine.body).toHaveLength(4);
    for (const view of mine.body) expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);

    const delays: number[] = [];
    const gate = { open: false };
    const streams = await Promise.all(
      mine.body.map((view) => openStream(view.callId, legs.get(view.device.id)!, delays, gate)),
    );
    await Bun.sleep(500);
    const cpuBefore = process.cpuUsage();
    const started = performance.now();
    gate.open = true;
    await Bun.sleep(2_000);
    const cpu = process.cpuUsage(cpuBefore);
    const wall = performance.now() - started;
    gate.open = false;
    for (const stream of streams) stream.close();
    await Promise.all(streams.map((stream) => stream.done));
    for (const view of mine.body) await anna.post(`/intercom/calls/${view.callId}/hangup`);
    for (const sip of legs.values()) sip.stopRtp();
    await reader.cancel().catch(() => undefined);
    await pump;

    const cores = (cpu.user + cpu.system) / 1_000 / wall;
    const median = [...delays].sort((a, b) => a - b)[Math.floor(delays.length / 2)] ?? Number.POSITIVE_INFINITY;
    console.log(`sip media load: frames ${delays.length}, median ${median.toFixed(1)} ms, cpu ${cores.toFixed(2)}`);
    expect(delays.length).toBeGreaterThan(40);
    expect(median).toBeLessThan(FRAME_MS);
    expect(cores).toBeLessThan(CPU_CORES);
  });

  async function openStream(
    callId: string,
    sip: FakeSipCall,
    delays: number[],
    gate: { open: boolean },
  ): Promise<{ done: Promise<void>; close: () => void }> {
    const controller = new AbortController();
    const response = await anna.raw(`/intercom/calls/${callId}/media`, { signal: controller.signal });
    expect(response.status).toBe(200);
    const done = (async () => {
      if (!response.body) return;
      const parser = new MediaFrameReader();
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          if (!value) continue;
          const frames = parser.push(value);
          if (!gate.open) continue;
          const now = performance.now();
          for (const frame of frames) {
            if (frame.type !== MEDIA_FRAME_TYPES.keyframe && frame.type !== MEDIA_FRAME_TYPES.video) continue;
            const sent = sip.sentFrames.get(frame.timestamp);
            if (sent === undefined || now - sent > 5_000) continue;
            delays.push(now - sent);
          }
        }
      } catch {
        // закрыл клиент
      }
    })();
    return { done, close: () => controller.abort() };
  }
});

async function until(condition: () => boolean, timeoutMs = 8_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(20);
  }
}
