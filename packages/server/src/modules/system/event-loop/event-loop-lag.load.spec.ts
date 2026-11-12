import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  addDays,
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type CurrentUser,
  type DeviceItem,
  type EventLoopLag,
  type IncomingCallView,
} from '@reflex/shared';
import { cpus } from 'node:os';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { FakeIsapiFleet } from '../../../testing/fake-isapi-fleet';
import { startFakeSipTerminal, type FakeSipCall, type FakeSipTerminal } from '../../../testing/fake-sip-terminal';
import { seedReportLoad, type ReportLoadFixture } from '../../../testing/report-load-fixture';
import { DEVICE_CONNECTION_SETTINGS } from '../../devices/connection/device-connection.constants';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { DeviceEventStreams } from '../../devices/events/device-event-streams';
import { DeviceEvents } from '../../devices/events/device-events';
import { DeviceSupervisor } from '../../devices/runtime/device-supervisor';
import { INTERCOM_CALL_SETTINGS } from '../../intercom/calls/intercom-call.settings';
import { SipAccountsRepository } from '../../intercom/sip/sip-accounts.repository';
import { SipDiagnostics } from '../../intercom/sip/sip-diagnostics';
import { SipStation } from '../../intercom/sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from '../../intercom/talk/intercom-talk.settings';
import { REPORT_TIME_ZONE } from '../../reports/report-definition';
import { EVENT_LOOP_LAG_SETTINGS, EventLoopLagMonitor } from './event-loop-lag-monitor';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';
/** Терминал звонка — на своём адресе: станция узнаёт терминал по адресу, флот слушает 127.0.0.1. */
const CALL_HOST = '127.0.0.2';
/** 40 терминалов по событию в секунду — 40 проходов/с, верх масштаба (ADR-0019, «Нагрузка»). */
const FLEET_DEVICES = 40;
const PHASE_MS = 20_000;
/** Окна монитора по 1 с, столько, сколько секунд в фазе: `current()` в конце фазы — ровно про неё. */
const MONITOR_WINDOW_MS = 1_000;

/**
 * Замер 2026-11-12 (шаг 252, до пула потоков — шаги 253–254), Ryzen 7 5700X × 16, всё в одном процессе, кроме
 * флота. Порогов нет: цифры «до». Цикл — максимум за фазу; кадр — медиана / максимум; проходы — медиана / максимум.
 *
 * | Фаза | Цикл | Кадр звонка | Пачка 40 проходов | Отчётов |
 * |---|---|---|---|---|
 * | 1. звонок + проходы | 4.4 мс | 0.2 / 6.7 мс | 455 / 475 мс | — |
 * | 2. + табель | 52 мс | 4.4 / 95.5 мс | 690 / 909 мс | 5 |
 * | 3. + PDF табеля | 488 мс | 4.7 / 93.8 мс | 671 / 1080 мс | 4 |
 *
 * В окне 1 с всего ~50 замеров цикла: p99 окна совпадает с максимумом, отдельно не пишется.
 *
 * После шага 253 (PDF — в пуле фоновых потоков, ADR-0050), 2026-11-12, та же машина, но занятая сторонними
 * программами (ЦП ~60 %): цифры между прогонами не сравнимы, сравниваются фазы одного прогона. Два прогона:
 *
 * | Фаза | Цикл | Кадр звонка | Пачка 40 проходов | Отчётов |
 * |---|---|---|---|---|
 * | 1. звонок + проходы | 27.3 / 14.1 мс | 0.5 / 19.3 · 0.5 / 31.8 мс | 565 / 744 · 613 / 748 мс | — |
 * | 2. + табель | 70.4 / 112.7 мс | 12.6 / 115.2 · 10.3 / 245.6 мс | 1188 / 1422 · 1100 / 1435 мс | 2 / 2 |
 * | 3. + PDF табеля | 141.1 / 123.3 мс | 11.8 / 178.8 · 8.7 / 158.1 мс | 1132 / 1384 · 1000 / 1315 мс | 2 / 2 |
 *
 * PDF больше не добавляет к табелю сотни мс (было 52 → 488 мс): фаза 3 — того же порядка, что фаза 2. Остаток —
 * расчёт табеля в основном потоке, его переносит шаг 254 (там же — повтор замера на тихой машине и порог).
 */

type Background = 'none' | 'timesheet' | 'pdf';

interface PhaseResult {
  readonly name: string;
  readonly monitor: EventLoopLag | null;
  readonly frames: { count: number; median: number; p99: number; max: number };
  readonly passages: { batches: number; median: number; max: number; lost: number };
  readonly reports: number;
}

/**
 * Шаг 252: исходные цифры задержки цикла событий под смешанной нагрузкой — звонок
 * домофона с потоком кадров, 40 терминалов с проходами и табель за месяц (данные
 * `seedReportLoad`: 3 млн строк журнала, 2000 сотрудников). Три фазы: только звонок и
 * проходы; то же + табель подряд; то же + PDF табеля подряд. Файл идёт вне
 * `bun run test` (`test:load`, база с диском).
 */
describe('Задержка цикла событий: звонок + табель + проходы (load)', () => {
  let e2e: E2eApp;
  let fixture: ReportLoadFixture;
  let admin: E2eClient;
  let anna: E2eClient;
  let fleet: FakeIsapiFleet;
  let callDevice: FakeIsapiDevice;
  let terminal: FakeSipTerminal;
  let callDeviceId: string;
  const fleetIds: string[] = [];
  let period: { period: string; from: string; to: string };

  beforeAll(async () => {
    fleet = await FakeIsapiFleet.start(FLEET_DEVICES);
    await fleet.allowStreams();
    callDevice = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-LOAD-0252' }, host: CALL_HOST });
    callDevice.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());

    e2e = await createE2eApp('event-loop-lag-load', {
      durable: true,
      override: (builder) =>
        builder
          .overrideProvider(REPORT_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue({ backoffInitialMs: 0, backoffMaxMs: 0, lostAuditDelayMs: 60 * MINUTE, livenessIntervalMs: 60 * MINUTE, offlineGraceMs: 0 })
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue({ ...DEFAULT_INTERCOM_TALK_SETTINGS, silenceMs: 10 * MINUTE, tickMs: 200 })
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue({ ringTimeoutMs: 30_000, admitDelayMs: 0 })
          .overrideProvider(EVENT_LOOP_LAG_SETTINGS)
          .useValue({ resolutionMs: 20, windowMs: MONITOR_WINDOW_MS, windows: PHASE_MS / MONITOR_WINDOW_MS }),
    });

    const seeded = performance.now();
    fixture = await seedReportLoad(e2e.prisma, new Date(), TZ);
    console.log(`Данные: ${((performance.now() - seeded) / 1000).toFixed(0)} с; строк events ${fixture.rows.events}`);
    period = { period: 'custom', from: addDays(fixture.today, -31), to: addDays(fixture.today, -1) };

    admin = await e2e.operator(['devices.manage', 'devices.view', 'intercom.manage', 'reports.view', 'reports.timesheet']);
    anna = await e2e.operator();
    const annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;

    for (let i = 0; i < FLEET_DEVICES; i += 1) {
      const created = await admin.post<DeviceItem>('/devices', { name: `Проходная ${i + 1}` });
      expect(created.status).toBe(201);
      const device = fleet.devices[i]!;
      const connection = { host: '127.0.0.1', port: device.port, scheme: 'http', login: device.login, password: device.password };
      expect((await admin.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
      fleetIds.push(created.body.id);
    }

    const created = await admin.post<DeviceItem>('/devices', { name: 'Домофон' });
    expect(created.status).toBe(201);
    callDeviceId = created.body.id;
    expect(
      (await admin.put(`/devices/${callDeviceId}/connection`, { host: CALL_HOST, port: callDevice.port, scheme: 'http', ...CREDENTIALS }))
        .status,
    ).toBe(200);
    // Как в device-fleet.load.spec: связь до принятия, затем принятие и ещё проход — открывает потоки.
    // Домофон — как в intercom-sip-media.load.spec: принят и с учётной записью SIP до первого прохода супервизора.
    await tick();
    await e2e.prisma.device.updateMany({ where: { id: { in: fleetIds } }, data: { adoptionState: 'adopted' } });
    await tick();
    await e2e.prisma.device.update({ where: { id: callDeviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, callDeviceId, 'rx252101', SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(callDeviceId);
    await e2e.get(SipStation).settled();
    terminal = await startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username: 'rx252101',
      password: SIP_PASSWORD,
      localAddress: CALL_HOST,
      rtpFrameBytes: 5_000,
      rtpGopLength: 25,
    });

    await tick();
    const streams = e2e.get(DeviceEventStreams);
    try {
      await until(() => fleetIds.every((id) => streams.statusOf(id).state === 'live'), 60_000);
    } catch (error) {
      const states = fleetIds.map((id) => streams.statusOf(id).state);
      throw new Error(`Streams did not open: ${JSON.stringify(Object.groupBy(states, (state) => state))}`, { cause: error });
    }
    expect(e2e.get(DeviceConnections).onlineSince(callDeviceId)).not.toBeNull();
    expect(
      (await admin.post('/intercom/numbers', { number: '5', name: 'Охрана', canOpenDoor: false, allTerminals: true, recipientIds: [annaId] }))
        .status,
    ).toBe(201);
  }, 1_800_000);

  afterAll(async () => {
    await terminal?.close();
    // Закрытие приложения рвёт потоки событий: fetch, оставшийся читать, повесил бы bun test.
    await e2e?.close();
    await fleet?.stop();
    await callDevice?.stop();
  });

  it('звонок + табель + проходы: исходные цифры', async () => {
    // Оператор на связи (SSE), иначе вызов некому предложить.
    const sse = await anna.raw('/sse');
    if (!sse.ok || !sse.body) throw new Error(`sse ${sse.status}`);
    const sseReader = sse.body.getReader();
    const ssePump = drain(sseReader);

    const sip = await terminal.dial('5');
    await sip.waitFor(180, 5_000);
    const [view] = (await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body;
    expect(view).toBeDefined();
    expect((await anna.post(`/intercom/calls/${view!.callId}/answer`)).status).toBe(201);
    const sink: { delays: number[] | null } = { delays: null };
    const media = await openStream(view!.callId, sip, sink);
    await Bun.sleep(1_000);

    const results: PhaseResult[] = [];
    results.push(await phase('1. звонок + проходы', 'none', sink));
    results.push(await phase('2. + табель за 31 день, 1000 сотрудников', 'timesheet', sink));
    results.push(await phase('3. + PDF этого табеля', 'pdf', sink));

    media.close();
    await media.done;
    await anna.post(`/intercom/calls/${view!.callId}/hangup`);
    sip.stopRtp();
    await sseReader.cancel().catch(() => undefined);
    await ssePump;

    const ms = (value: number) => value.toFixed(1);
    console.log(
      [
        `\nШаг 252, процессор: ${cpus()[0]?.model ?? '?'} × ${cpus().length}; фазы по ${PHASE_MS / 1000} с`,
        ...results.map((result) =>
          [
            result.name,
            `   цикл (монитор, ${result.monitor?.windowSeconds ?? '—'} с): худший p99 окна ${result.monitor?.p99Ms ?? '—'} мс, ` +
              `максимум ${result.monitor?.maxMs ?? '—'} мс`,
            `   кадр звонка: ${result.frames.count} кадров, медиана ${ms(result.frames.median)} мс, p99 ${ms(result.frames.p99)} мс, ` +
              `максимум ${ms(result.frames.max)} мс`,
            `   пачка ${FLEET_DEVICES} проходов до журнала: ${result.passages.batches} пачек, медиана ${result.passages.median.toFixed(0)} мс, ` +
              `максимум ${result.passages.max.toFixed(0)} мс, не дождались ${result.passages.lost}`,
            `   отчётов за фазу: ${result.reports}`,
          ].join('\n'),
        ),
      ].join('\n'),
    );

    // Порогов нет (шаг 252, решение 5): только что сценарий отработал.
    for (const result of results) {
      expect(result.frames.count).toBeGreaterThan(100);
      expect(result.passages.batches).toBeGreaterThan(0);
      expect(result.passages.lost).toBe(0);
      expect(result.monitor).not.toBeNull();
    }
    expect(results[1]!.reports).toBeGreaterThan(0);
    expect(results[2]!.reports).toBeGreaterThan(0);
  }, 600_000);

  async function phase(name: string, background: Background, sink: { delays: number[] | null }): Promise<PhaseResult> {
    const delays: number[] = [];
    const passageMs: number[] = [];
    let lost = 0;
    let reports = 0;
    let running = true;
    const work = (async () => {
      if (background === 'none') return;
      const query = { ...period, departments: fixture.halfRootId };
      while (running) {
        if (background === 'timesheet') {
          expect((await admin.get(`/reports/timesheet`, query)).status).toBe(200);
        } else {
          const res = await admin.raw(`/reports/timesheet/pdf?${new URLSearchParams(query)}`, { method: 'POST' });
          expect(res.status).toBe(200);
          await res.arrayBuffer();
        }
        reports += 1;
      }
    })();
    // Отчёт успел начаться: фаза меряет работу под ним, а не до него.
    if (background !== 'none') await Bun.sleep(300);

    sink.delays = delays;
    const started = performance.now();
    let stored = await storedPassages();
    while (performance.now() - started < PHASE_MS) {
      const batchAt = performance.now();
      await fleet.addEvents(1);
      const expected = stored + FLEET_DEVICES;
      for (;;) {
        stored = await storedPassages();
        if (stored >= expected) break;
        if (performance.now() - batchAt > 10_000) {
          lost += expected - stored;
          break;
        }
        await Bun.sleep(20);
      }
      passageMs.push(performance.now() - batchAt);
      await Bun.sleep(Math.max(0, 1_000 - (performance.now() - batchAt)));
    }
    sink.delays = null;
    // Монитор — единственная гистограмма процесса (в Bun экземпляры делят состояние): его окна и есть фаза.
    const monitor = e2e.get(EventLoopLagMonitor).current();
    running = false;
    await work;

    return {
      name,
      monitor,
      frames: { count: delays.length, median: percentile(delays, 50), p99: percentile(delays, 99), max: Math.max(...delays) },
      passages: { batches: passageMs.length, median: percentile(passageMs, 50), max: Math.max(...passageMs), lost },
      reports,
    };
  }

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  function storedPassages(): Promise<number> {
    return e2e.prisma.event.count({ where: { type: null, deviceId: { in: fleetIds } } });
  }

  async function openStream(
    callId: string,
    sip: FakeSipCall,
    sink: { delays: number[] | null },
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
          const delays = sink.delays;
          if (delays === null) continue;
          const now = performance.now();
          for (const frame of frames) {
            if (frame.type !== MEDIA_FRAME_TYPES.keyframe && frame.type !== MEDIA_FRAME_TYPES.video) continue;
            const sent = sip.sentFrames.get(frame.timestamp);
            if (sent === undefined || now - sent > 10_000) continue;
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

async function drain(reader: { read(): Promise<{ done: boolean }> }): Promise<void> {
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } catch {
    // закрыл клиент
  }
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))]!;
}

async function until(condition: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(50);
  }
}
