import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { addDays, type DeviceItem, type PresenceSnapshot, type ReportResult, type SaveDeviceConnectionDto } from '@reflex/shared';
import { cpus } from 'node:os';
import { Prisma } from '../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeAcsEventInput, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { REPORT_LOAD_EVENTS, REPORT_LOAD_PERSONAS, seedReportLoad, type ReportLoadFixture } from '../../testing/report-load-fixture';
import { DEVICE_CONNECTION_SETTINGS } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../devices/events/device-events';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { eventsSourceSql } from '../events/events-source.sql';
import { REPORT_TIME_ZONE } from './report-definition';
import { effectivePassagesSql } from './sql/effective-passages.sql';
import { presenceSql } from './sql/presence.sql';
import { terminalEventsSql } from './sql/terminal-events.sql';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
const RUNS = 3;
const INGEST_EVENTS = 100;
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(0)} МБ`;
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * Шаг 157 [GATE]: отчёты на объёме реального объекта (stage4, «Сценарии
 * приёмки» → «Нагрузка»). Данные — `seedReportLoad` (3 млн строк `events`,
 * 2000 сотрудников, 40 дверей) в схеме файла; замеры — через HTTP, как их
 * видит оператор: медиана 3 прогонов после прогрева. Лимиты — dev-машины; не
 * выполнен — записать цифры и обсудить, а не подгонять.
 *
 * Отчёты с периодом — за 31 день по вчера включительно: месяц целиком в
 * прошлом, табель — 31 колонка дней. Файл идёт вне параллельного прогона
 * (`test:load`).
 */
describe('Отчёты на 3 млн строк журнала, 2000 сотрудников, 40 дверей (load)', () => {
  let e2e: E2eApp;
  let fixture: ReportLoadFixture;
  let reader: E2eClient;
  let fake: FakeIsapiDevice;
  let ingestDeviceId: string;
  const results: string[] = [];
  let period: { period: string; from: string; to: string };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-REPORTS-LOAD-157' } });
    // Без потока событий: поиск по журналу запускает только тест (`fetchOnce`).
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('reports-load', {
      durable: true,
      override: (builder) =>
        builder
          .overrideProvider(REPORT_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue({ backoffInitialMs: 0, backoffMaxMs: 0, lostAuditDelayMs: 60 * MINUTE, livenessIntervalMs: 60 * MINUTE, offlineGraceMs: 0 })
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 }),
    });

    const started = performance.now();
    fixture = await seedReportLoad(e2e.prisma, new Date(), TZ);
    console.log(
      `Данные: ${((performance.now() - started) / 1000).toFixed(0)} с; строк events ${fixture.rows.events} ` +
        `(проходов ${fixture.rows.passages}, отказов ${fixture.rows.denied}, тревог ${fixture.rows.alarms}, ` +
        `аудита ${fixture.rows.audit}, «дверь открыта/закрыта» ${fixture.rows.doorNoise}); abandoned ${fixture.rows.abandoned}`,
    );
    period = { period: 'custom', from: addDays(fixture.today, -31), to: addDays(fixture.today, -1) };
    reader = await e2e.operator(['reports.view', 'reports.timesheet', 'devices.manage', 'devices.view']);

    // Терминал приёма событий: принят, курсор в конце пустого журнала.
    const created = await reader.post<DeviceItem>('/devices', { name: 'Проходная приёма (нагрузка)' });
    expect(created.status).toBe(201);
    ingestDeviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await reader.put(`/devices/${ingestDeviceId}/connection`, connection)).status).toBe(200);
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
    await e2e.prisma.device.update({ where: { id: ingestDeviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(DeviceEvents).fetchOnce(ingestDeviceId);
  }, 1_800_000);

  afterAll(async () => {
    console.log(`\nШаг 157, процессор: ${cpus()[0]?.model ?? '?'} × ${cpus().length}\n${results.join('\n')}`);
    await e2e?.close();
    await fake?.stop();
  });

  /** Медиана `RUNS` прогонов после прогрева; последний ответ — для проверок. */
  async function measure<T>(label: string, limitMs: number, run: () => Promise<T>): Promise<{ ms: number; last: T }> {
    let last = await run();
    const durations: number[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      const start = performance.now();
      last = await run();
      durations.push(performance.now() - start);
    }
    const ms = median(durations);
    results.push(`${label}: медиана ${ms.toFixed(0)} мс (${durations.map((d) => d.toFixed(0)).join(' / ')}), лимит ${limitMs} мс`);
    return { ms, last };
  }

  async function report(type: string, query: Record<string, string>): Promise<ReportResult> {
    const res = await reader.get<ReportResult>(`/reports/${type}`, query);
    expect(res.status).toBe(200);
    return res.body;
  }

  const dataRows = (result: ReportResult) =>
    result.sections.reduce((sum, section) => sum + (section.kind === 'table' ? section.rows.filter((row) => row.kind === 'data').length : 0), 0);

  it('данные: 3 млн строк журнала, 2000 сотрудников', async () => {
    expect(fixture.rows.events).toBe(REPORT_LOAD_EVENTS);
    expect(await e2e.prisma.persona.count({ where: { deletedAt: null } })).toBe(REPORT_LOAD_PERSONAS);
  });

  it('GET /presence (снимок табло) — < 300 мс', async () => {
    const { ms, last } = await measure('GET /presence', 300, async () => {
      const res = await reader.get<PresenceSnapshot>('/presence');
      expect(res.status).toBe(200);
      return res.body;
    });
    results.push(`   внутри ${last.people.length} человек, дверей «выход кнопкой» ${last.exitButtonOnlyDoors.length}`);
    expect(last.people.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(300);
  }, 120_000);

  it('отчёты presence и evacuation — < 1 с', async () => {
    const presence = await measure('presence (отчёт)', 1000, () => report('presence', {}));
    const evacuation = await measure('evacuation (отчёт)', 1000, () => report('evacuation', {}));
    expect(presence.ms).toBeLessThan(1000);
    expect(evacuation.ms).toBeLessThan(1000);
  }, 120_000);

  it('passages — 10 000 строк — < 2 с', async () => {
    const { ms, last } = await measure('passages, 31 день, 10 000 строк', 2000, () => report('passages', period));
    expect(last.rowCount).toBe(10_000);
    expect(last.truncated).toBe(true);
    expect(ms).toBeLessThan(2000);
  }, 120_000);

  it('timesheet — месяц, 1000 сотрудников — < 8 с', async () => {
    const { ms, last } = await measure('timesheet, 31 день, 1000 сотрудников', 8000, () =>
      report('timesheet', { ...period, departments: fixture.halfRootId }),
    );
    expect(dataRows(last)).toBe(REPORT_LOAD_PERSONAS / 2);
    expect(ms).toBeLessThan(8000);
  }, 300_000);

  it('lateness — месяц, 2000 сотрудников — < 10 с', async () => {
    const { ms } = await measure('lateness, 31 день, 2000 сотрудников', 10_000, () => report('lateness', period));
    expect(ms).toBeLessThan(10_000);
  }, 300_000);

  it('violations — 31 день — < 10 с', async () => {
    const { ms } = await measure('violations, 31 день', 10_000, () => report('violations', period));
    expect(ms).toBeLessThan(10_000);
  }, 300_000);

  it('departmentAttendance — 31 день — < 8 с', async () => {
    const { ms } = await measure('departmentAttendance, 31 день', 8000, () => report('departmentAttendance', period));
    expect(ms).toBeLessThan(8000);
  }, 300_000);

  it('PDF timesheet (1000 строк × 35 колонок) — < 10 с, прирост памяти < 200 МБ', async () => {
    const query = new URLSearchParams({ ...period, departments: fixture.halfRootId });
    const pdf = async () => {
      const res = await reader.raw(`/reports/timesheet/pdf?${query}`, { method: 'POST' });
      expect(res.status).toBe(200);
      return new Uint8Array(await res.arrayBuffer());
    };
    await pdf();
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    let peak = before;
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 20);
    const durations: number[] = [];
    let bytes = new Uint8Array();
    for (let i = 0; i < RUNS; i += 1) {
      const start = performance.now();
      bytes = await pdf();
      durations.push(performance.now() - start);
    }
    clearInterval(sampler);
    peak = Math.max(peak, process.memoryUsage().rss);
    const ms = median(durations);
    results.push(
      `PDF timesheet, 1000 строк: медиана ${ms.toFixed(0)} мс (${durations.map((d) => d.toFixed(0)).join(' / ')}), ` +
        `${(bytes.byteLength / 1024).toFixed(0)} КБ; RSS до ${mb(before)}, пик ${mb(peak)}, прирост ${mb(peak - before)}`,
    );
    expect(ms).toBeLessThan(10_000);
    expect(peak - before).toBeLessThan(200 * 1024 * 1024);
  }, 300_000);

  it('приём 100 событий во время табеля — не медленнее чем вдвое против замера без отчёта', async () => {
    const events = e2e.get(DeviceEvents);
    const ingest = async () => {
      fake.addEvents(...Array.from({ length: INGEST_EVENTS }, () => PASS));
      const start = performance.now();
      await events.fetchOnce(ingestDeviceId);
      return performance.now() - start;
    };

    await ingest();
    const idle: number[] = [];
    for (let i = 0; i < RUNS; i += 1) idle.push(await ingest());

    // Табель по всему объекту крутится, пока идут замеры приёма: замеры ложатся на все его фазы.
    let reportsDone = 0;
    let running = true;
    const background = (async () => {
      while (running) {
        await report('timesheet', { ...period, departments: fixture.halfRootId });
        reportsDone += 1;
      }
    })();
    await Bun.sleep(100);
    const busy: number[] = [];
    while (busy.length < RUNS || reportsDone < 2) busy.push(await ingest());
    running = false;
    await background;

    const idleMs = median(idle);
    const busyMs = median(busy);
    results.push(
      `Приём ${INGEST_EVENTS} событий: без отчёта медиана ${idleMs.toFixed(0)} мс (${idle.map((d) => d.toFixed(0)).join(' / ')}); ` +
        `во время табеля медиана ${busyMs.toFixed(0)} мс, максимум ${Math.max(...busy).toFixed(0)} мс ` +
        `(${busy.length} замеров за ${reportsDone} табеля); отношение ${(busyMs / idleMs).toFixed(2)}`,
    );
    const stored = await e2e.prisma.event.count({ where: { deviceId: ingestDeviceId, type: null } });
    expect(stored).toBe(INGEST_EVENTS * (1 + RUNS + busy.length));
    expect(busyMs).toBeLessThanOrEqual(idleMs * 2);
  }, 600_000);

  it('EXPLAIN: запросы отчётов читают только партиции периода', async () => {
    const from = new Date(`${period.from}T00:00:00+03:00`);
    const to = new Date(`${addDays(period.to, 1)}T00:00:00+03:00`);
    // Партиция — месяц UTC; день с запасом в обе стороны покрывает сдвиг пояса.
    const partitionsOf = (first: string, days: number) =>
      new Set(Array.from({ length: days + 3 }, (_, day) => `events_${addDays(first, day - 1).slice(0, 7).replace('-', '_')}`));
    const months = partitionsOf(period.from, 31);

    const personaIds = (await e2e.prisma.persona.findMany({ select: { id: true }, take: REPORT_LOAD_PERSONAS / 2 })).map((p) => p.id);
    const source = eventsSourceSql(false);
    const queries: Array<[string, Prisma.Sql, Set<string>]> = [
      ['проходы за 31 день (passages)', effectivePassagesSql({ source, from, to }), months],
      ['проходы за 31 день с архивом (archive=1)', effectivePassagesSql({ source: eventsSourceSql(true), from, to }), months],
      ['проходы 1000 сотрудников (табель)', effectivePassagesSql({ source, from, to, personaIds }), months],
      ['отказы за 31 день (violations)', terminalEventsSql({ source, from, to }, ['denied']), months],
      ['кто внутри (presenceSql, 14 дней)', presenceSql({ now: new Date() }), partitionsOf(addDays(fixture.today, -14), 15)],
    ];
    for (const [label, sql, allowed] of queries) {
      const plan = (await e2e.prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`EXPLAIN (ANALYZE, BUFFERS) ${sql}`).map(
        (row) => row['QUERY PLAN'],
      );
      const partitions = [...new Set(plan.join('\n').match(/events_\d{4}_\d{2}/g) ?? [])].sort();
      const execution = plan.find((line) => line.startsWith('Execution Time')) ?? '';
      const buffers = plan.find((line) => line.trim().startsWith('Buffers')) ?? '';
      // Оценка стоимости выше `jit_above_cost` включает JIT Postgres — его время отдельной строкой.
      const jit = plan.find((line) => line.trim().startsWith('Timing:'))?.trim() ?? 'JIT нет';
      const parallel = plan.filter((line) => /Parallel|Workers Planned|Workers Launched/.test(line.trim())).map((line) => line.trim()).join(' | ') || 'serial';
      results.push(`EXPLAIN ${label}: партиции ${partitions.join(', ')}; ${execution}; ${buffers.trim()}; ${jit}; ${parallel}`);
      expect(partitions.length).toBeGreaterThan(0);
      for (const partition of partitions) expect([...allowed]).toContain(partition);
    }
  }, 300_000);
});
