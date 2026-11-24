import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { SYSTEM_METRICS_EVENT, type CurrentUser, type SystemMetrics } from '@reflex/shared';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { EVENT_LOOP_LAG_SETTINGS } from '../event-loop/event-loop-lag-monitor';
import { SYSTEM_METRICS_INTERVAL, SystemMetricsStream } from './system-metrics.stream';
import { SYSTEM_METRICS_SOURCE, type SystemMetricsSource } from './system-metrics.source';

/** Показания растут на каждом снимке — второй кадр уже со скоростями. */
let samples = 0;
const fakeSource: SystemMetricsSource = {
  cpuTimes: () => ({ idle: 1000 + samples * 100, total: 2000 + samples * 400 }),
  cpuCount: () => 4,
  loadAverage: () => [0.4, 0.3, 0.2],
  memory: async () => {
    samples += 1;
    return { totalBytes: 4 * 1024 ** 3, availableBytes: 3 * 1024 ** 3, swap: null };
  },
  disk: async () => ({ totalBytes: 32 * 1024 ** 3, availableBytes: 20 * 1024 ** 3, freeBytes: 21 * 1024 ** 3 }),
  network: async () => [{ name: 'eth0', rxBytes: samples * 10_000, txBytes: samples * 2_000, linkSpeedBitsPerSecond: 100_000_000 }],
  temperatureCelsius: async () => 47.5,
  systemUptimeSeconds: () => 86_400,
  processRssBytes: () => 150 * 1024 ** 2,
  processUptimeSeconds: () => 600,
};

const TEST_INTERVAL_MS = 40;

/** Мониторинг сервера (ADR-0028): поток кадров под `system.view`, только пока его смотрят. */
describe('поток мониторинга /system/metrics/stream (e2e)', () => {
  let e2e: E2eApp;
  let stream: SystemMetricsStream;
  const readers: ReadableStreamDefaultReader[] = [];

  beforeAll(async () => {
    e2e = await createE2eApp('system-metrics', {
      override: (builder) =>
        builder
          .overrideProvider(SYSTEM_METRICS_SOURCE)
          .useValue(fakeSource)
          .overrideProvider(SYSTEM_METRICS_INTERVAL)
          .useValue(TEST_INTERVAL_MS)
          // Окно короче интервала кадров: задержка цикла есть уже во втором-третьем кадре.
          .overrideProvider(EVENT_LOOP_LAG_SETTINGS)
          .useValue({ resolutionMs: 5, windowMs: 20, windows: 3 }),
    });
    stream = e2e.get(SystemMetricsStream);
  });

  afterEach(async () => {
    for (const reader of readers.splice(0)) await reader.cancel().catch(() => undefined);
    await waitUntil(() => stream.state.viewers === 0);
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function open(client: E2eClient): Promise<{ response: Response; reader: ReadableStreamDefaultReader }> {
    const response = await client.raw('/system/metrics/stream');
    const reader = response.body!.getReader() as unknown as ReadableStreamDefaultReader;
    readers.push(reader);
    return { response, reader };
  }

  /** Кадры `system.metrics`, пока не наберётся `count` (или поток не закроется). */
  async function readFrames(reader: ReadableStreamDefaultReader, count: number): Promise<SystemMetrics[]> {
    const decoder = new TextDecoder();
    const frames: SystemMetrics[] = [];
    let buffer = '';
    while (frames.length < count) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value as Uint8Array, { stream: true });
      for (let boundary = buffer.indexOf('\n\n'); boundary !== -1; boundary = buffer.indexOf('\n\n')) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = /^event: (.+)$/m.exec(raw)?.[1];
        const data = /^data: (.+)$/m.exec(raw)?.[1];
        if (event === SYSTEM_METRICS_EVENT && data) frames.push(JSON.parse(data) as SystemMetrics);
      }
    }
    return frames;
  }

  it('без сессии — 401, без system.view — 403; показания не снимаются', async () => {
    expect((await e2e.anonymous().raw('/system/metrics/stream')).status).toBe(401);
    const stranger = await e2e.operator(['devices.view']);
    expect((await stranger.raw('/system/metrics/stream')).status).toBe(403);
    expect(stream.state).toEqual({ viewers: 0, running: false });
  });

  it('с system.view — кадры раз в интервал: память, диск, сеть, процессор', async () => {
    const admin = await e2e.operator(['system.view']);
    const { response, reader } = await open(admin);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');

    const [first, second] = await readFrames(reader, 2);
    expect(first!.memory).toEqual({ totalBytes: 4 * 1024 ** 3, usedBytes: 1024 ** 3 });
    expect(first!.disk).toEqual({ totalBytes: 32 * 1024 ** 3, usedBytes: 11 * 1024 ** 3, freeBytes: 20 * 1024 ** 3 });
    expect(first!.cpu).toMatchObject({ usagePercent: null, cores: 4, temperatureCelsius: 47.5 });
    expect(second!.cpu.usagePercent).toBe(75);
    expect(second!.network![0]!.rxBytesPerSecond).toBeGreaterThan(0);
  });

  it('кадр несёт задержку цикла событий (шаг 252)', async () => {
    const admin = await e2e.operator(['system.view']);
    const { reader } = await open(admin);

    const lag = (await readFrames(reader, 10)).findLast((frame) => frame.eventLoop !== null)?.eventLoop ?? null;
    expect(lag).not.toBeNull();
    expect(lag!.maxMs).toBeGreaterThanOrEqual(lag!.p99Ms);
    expect(lag!.windowSeconds).toBeGreaterThanOrEqual(0);
  });

  it('снятие показаний идёт, только пока есть зритель', async () => {
    const admin = await e2e.operator(['system.view']);
    const { reader } = await open(admin);
    await readFrames(reader, 1);
    expect(stream.state).toEqual({ viewers: 1, running: true });

    await reader.cancel();
    await waitUntil(() => stream.state.viewers === 0);
    expect(stream.state.running).toBe(false);

    const before = samples;
    await Bun.sleep(TEST_INTERVAL_MS * 4);
    expect(samples).toBe(before);
  });

  it('отзыв прав закрывает поток пользователя, чужой — продолжает', async () => {
    const victim = await e2e.operator(['system.view']);
    const other = await e2e.operator(['system.view']);
    const victimStream = await open(victim);
    const otherStream = await open(other);
    await readFrames(victimStream.reader, 1);
    await readFrames(otherStream.reader, 1);

    const me = await victim.get<CurrentUser>('/auth/me');
    e2e.get(DomainEventsService).emit('user.permissionsChanged', { userId: me.body.id });

    // Поток закрыт сервером: чтение доходит до конца, а не ждёт кадров.
    await readFrames(victimStream.reader, Number.POSITIVE_INFINITY);
    expect(stream.state.viewers).toBe(1);
    expect(await readFrames(otherStream.reader, 1)).toHaveLength(1);
  });
});

async function waitUntil(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitUntil: timeout');
    await Bun.sleep(10);
  }
}
