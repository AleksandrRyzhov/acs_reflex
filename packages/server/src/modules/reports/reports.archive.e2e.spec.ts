import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import {
  REPORT_ARCHIVE_UNSUPPORTED,
  REPORT_CATALOG,
  REPORT_MESSAGES,
  presetToReportQuery,
  reportQuerySchema,
  zonedInstant,
  type ErrorResponse,
  type ReportPreset,
  type ReportResult,
  type ReportType,
} from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { moveMonthToArchiveForTest } from '../../testing/events-archive';
import { EventsArchiveState } from '../events/events-archive-state';
import { EventsPartitionService } from '../events/events-partition.service';
import { listJournalPartitions } from '../events/events-partitions.catalog';
import { eventsSourceSql } from '../events/events-source.sql';
import { PassagesReport } from './definitions/passages.report';
import { REPORT_TIME_ZONE } from './report-definition';
import { ReportsService, archiveBoundaryText } from './reports.service';
import { effectivePassagesSql } from './sql/effective-passages.sql';
import { terminalEventsSql } from './sql/terminal-events.sql';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const DENIED_NO_RIGHTS = { major: 0x5, minor: 0x06 };

/** Четыре месяца 2025 года: май и июнь уходят в архив, июль и август остаются в `events`. */
const MONTHS = ['2025-05', '2025-06', '2025-07', '2025-08'] as const;
/** Архивный месяц — июнь целиком (в поясе сервера). */
const ARCHIVED_JUNE = { period: 'custom', from: '2025-06-01', to: '2025-06-30' };
/** Первый месяц после границы: граница 01.07.2025 00:00 UTC — это 03:00 по Москве. */
const JULY = { period: 'custom', from: '2025-07-01', to: '2025-07-31' };

const ARCHIVABLE = (Object.keys(REPORT_CATALOG) as ReportType[]).filter((type) => REPORT_CATALOG[type].archivable);

/** Имена таблиц из плана `EXPLAIN (FORMAT JSON)` — обход дерева по `Relation Name`. */
function relationsOf(plan: unknown): Set<string> {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'Relation Name' && typeof value === 'string') names.add(value);
      else walk(value);
    }
  };
  walk(typeof plan === 'string' ? JSON.parse(plan) : plan);
  return names;
}

/**
 * Отчёты с архивными событиями (шаг 236, ADR-0047, п. 16–17): проходы в четырёх
 * месяцах, два старших переносятся в архив хелпером шага 234. Результаты
 * отчётов за архивный месяц снимаются до переноса и сравниваются с отчётом
 * `archive=1` после него.
 */
describe('Отчёты с архивными событиями (e2e)', () => {
  let e2e: E2eApp;
  let operator: E2eClient;
  let departmentId: string;
  let serial = 0;
  /** `sections` отчётов за июнь — до переноса в архив. */
  const before = new Map<ReportType, ReportResult['sections']>();

  beforeAll(async () => {
    e2e = await createE2eApp('reports-archive', {
      override: (builder) => builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ),
    });
    operator = await e2e.operator(['reports.view', 'reports.timesheet']);

    const weekly = await e2e.prisma.workSchedule.create({
      data: {
        name: 'Пятидневка',
        kind: 'weekly',
        lateToleranceMinutes: 5,
        earlyToleranceMinutes: 5,
        calculation: 'firstLast',
        respectHolidays: true,
        days: {
          create: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) =>
            dayIndex <= 5
              ? { dayIndex, isWorking: true, startMinute: 540, durationMinutes: 540, breakMinutes: 60 }
              : { dayIndex, isWorking: false, startMinute: null, durationMinutes: null, breakMinutes: 0 },
          ),
        },
      },
    });
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    await e2e.prisma.departmentWorkSchedule.create({
      data: { departmentId, validFrom: toDbDate('2025-01-01'), workScheduleId: weekly.id },
    });
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Архив', slot: 45 } })).id;
    const personaId = (
      await e2e.prisma.persona.create({
        data: {
          lastName: 'Петров',
          firstName: 'Пётр',
          middleName: 'Петрович',
          searchName: 'петров пётр петрович',
          departmentId,
          accessGroupId: groupId,
        },
      })
    ).id;

    // В каждом месяце — два рабочих дня с опозданием и отказ в доступе.
    const rows: Prisma.EventCreateManyInput[] = [];
    for (const month of MONTHS) {
      for (const day of ['02', '03']) {
        rows.push(passage(personaId, `${month}-${day}`, 9 * 60 + 10, 'in'));
        rows.push(passage(personaId, `${month}-${day}`, 18 * 60, 'out'));
      }
      rows.push({ ...passage(personaId, `${month}-04`, 8 * 60, 'in'), ...DENIED_NO_RIGHTS, kind: isapiEventKind(DENIED_NO_RIGHTS.major, DENIED_NO_RIGHTS.minor) });
    }
    await e2e.get(EventsPartitionService).ensurePartitionsFor(rows.map((row) => new Date(row.occurredAt!)));
    await e2e.prisma.event.createMany({ data: rows });

    for (const type of ARCHIVABLE) before.set(type, (await report(type, ARCHIVED_JUNE)).body.sections);

    const state = e2e.get(EventsArchiveState);
    await moveMonthToArchiveForTest(e2e.prisma, new Date(Date.UTC(2025, 4, 1)), state);
    await moveMonthToArchiveForTest(e2e.prisma, new Date(Date.UTC(2025, 5, 1)), state);
    expect(state.boundary()).toEqual(new Date('2025-07-01T00:00:00Z'));
  });

  afterAll(async () => {
    await e2e?.close();
  });

  function passage(personaId: string, date: string, minuteOfDay: number, direction: 'in' | 'out') {
    const occurredAt = zonedInstant(date, minuteOfDay, TZ);
    return {
      occurredAt,
      deviceId: '00000000-0000-4000-8000-000000000236',
      deviceNameSnapshot: 'Проходная',
      serialNo: BigInt(++serial),
      major: FACE_ACCESS.major,
      minor: FACE_ACCESS.minor,
      kind: isapiEventKind(FACE_ACCESS.major, FACE_ACCESS.minor),
      receivedAt: occurredAt,
      personaId,
      departmentId,
      fromTerritoryId: direction === 'in' ? null : 1,
      toTerritoryId: direction === 'in' ? 1 : null,
    } satisfies Prisma.EventCreateManyInput;
  }

  function report(type: ReportType, query: Record<string, string>) {
    return operator.get<ReportResult & ErrorResponse>(`/reports/${type}`, { departments: departmentId, ...query });
  }

  const archiveWarnings = (result: ReportResult) => result.notes.filter((note) => note.kind === 'archiveNotIncluded');

  it('отчёт с архивом видит архивные проходы', async () => {
    const withArchive = await report('passages', { ...ARCHIVED_JUNE, archive: '1' });
    expect(withArchive.status).toBe(200);
    expect(withArchive.body.rowCount).toBe(4);
    expect(archiveWarnings(withArchive.body)).toEqual([]);
    expect(withArchive.body.subtitle).toContain(REPORT_MESSAGES.subtitleWithArchive);

    const without = await report('passages', ARCHIVED_JUNE);
    expect(without.status).toBe(200);
    expect(without.body.rowCount).toBe(0);
    expect(without.body.subtitle).not.toContain(REPORT_MESSAGES.subtitleWithArchive);
    expect(archiveWarnings(without.body)).toEqual([
      { tone: 'warning', text: REPORT_MESSAGES.archiveNotIncluded('01.07.2025 03:00'), kind: 'archiveNotIncluded' },
    ]);
  });

  it('табель без галочки на границе архива предупреждает', async () => {
    // Начало июля по Москве — 30.06 21:00 UTC: первые три часа месяца — в архивном июне.
    const res = await report('timesheet', JULY);
    expect(res.status).toBe(200);
    const [warning] = archiveWarnings(res.body);
    expect(warning?.text).toBe(REPORT_MESSAGES.archiveNotIncluded('01.07.2025 03:00'));
    expect(warning?.text).toContain('03:00');
    expect(res.body.notes[0]).toEqual(warning!);

    // С галочкой — без предупреждения.
    expect(archiveWarnings((await report('timesheet', { ...JULY, archive: '1' })).body)).toEqual([]);
    // Август целиком после границы — предупреждать не о чем.
    expect(archiveWarnings((await report('timesheet', { period: 'custom', from: '2025-08-01', to: '2025-08-31' })).body)).toEqual([]);
  });

  it('граница ровно в полночь пояса — дата без времени', () => {
    expect(archiveBoundaryText(new Date('2025-07-01T00:00:00Z'), 'UTC')).toBe('01.07.2025');
    expect(archiveBoundaryText(new Date('2025-07-01T00:00:00Z'), TZ)).toBe('01.07.2025 03:00');
  });

  it('свежий период с галочкой не читает архив', async () => {
    const archived = new Set((await listJournalPartitions(e2e.prisma, 'events_archive')).map((partition) => partition.name));
    expect(archived).toEqual(new Set(['events_2025_05', 'events_2025_06']));

    const plan = async (sql: Prisma.Sql) =>
      relationsOf((await e2e.prisma.$queryRaw<Array<{ 'QUERY PLAN': unknown }>>`EXPLAIN (FORMAT JSON) ${sql}`)[0]!['QUERY PLAN']);
    const scope = (from: string, to: string) => ({
      source: eventsSourceSql(true),
      from: new Date(`${from}T00:00:00Z`),
      to: new Date(`${to}T00:00:00Z`),
    });

    for (const [label, build] of [
      ['effectivePassagesSql', (s: ReturnType<typeof scope>) => effectivePassagesSql(s)],
      ['terminalEventsSql', (s: ReturnType<typeof scope>) => terminalEventsSql(s, ['denied'])],
    ] as const) {
      const fresh = await plan(build(scope('2025-08-01', '2025-09-01')));
      expect([label, [...fresh].filter((name) => archived.has(name))]).toEqual([label, []]);
      expect([label, fresh.has('events_2025_08')]).toEqual([label, true]);

      // Обход плана видит архивные партиции, когда период до них доходит.
      const old = await plan(build(scope('2025-06-01', '2025-07-01')));
      expect([label, old.has('events_2025_06'), old.has('events_2025_08')]).toEqual([label, true, false]);
    }
  });

  it('каждый archivable отчёт с архивом за архивный месяц даёт те же строки, что до переноса', async () => {
    expect(ARCHIVABLE.sort()).toEqual(
      ['departmentAttendance', 'lateness', 'passages', 'timesheet', 'timesheetDays', 'violations'].sort() as ReportType[],
    );
    for (const type of ARCHIVABLE) {
      const res = await report(type, { ...ARCHIVED_JUNE, archive: '1' });
      expect([type, res.status]).toEqual([type, 200]);
      expect([type, res.body.sections]).toEqual([type, before.get(type)!]);
    }
    // Проверка не пустая: проходы и отказы до переноса были.
    expect(JSON.stringify(before.get('passages'))).toContain('Проходная');
    expect(JSON.stringify(before.get('violations'))).toContain('Проходная');
  });

  it('тайм-аут с архивом — 120 с и тот же код с archive: 1', async () => {
    const passages = e2e.get(PassagesReport);
    const timeouts: string[] = [];
    const spy = spyOn(passages, 'run').mockImplementation(async (ctx) => {
      timeouts.push((await ctx.tx.$queryRaw<Array<{ statement_timeout: string }>>`SHOW statement_timeout`)[0]!.statement_timeout);
      // Отмену Postgres вызываем сами: ждать 120 с тест не может.
      await ctx.tx.$executeRaw`SET LOCAL statement_timeout = '10ms'`;
      await ctx.tx.$queryRaw`SELECT pg_sleep(1)`;
      throw new Error('unreachable');
    });
    try {
      const archived = await report('passages', { ...ARCHIVED_JUNE, archive: '1' });
      expect(archived.status).toBe(503);
      expect(archived.body.code).toBe('reports.timeout');
      expect(archived.body.params).toEqual({ seconds: 120, archive: 1 });
      expect(archived.body.message).toContain('120 секунд');

      const plain = await report('passages', ARCHIVED_JUNE);
      expect(plain.body.code).toBe('reports.timeout');
      expect(plain.body.params).toEqual({ seconds: 30 });
      expect(plain.body.message).toContain('30 секунд');
    } finally {
      spy.mockRestore();
    }
    expect(timeouts).toEqual(['2min', '30s']);
  });

  it('archive=1 у отчёта «на сейчас» — 400 с fieldErrors.archive', async () => {
    for (const type of ['presence', 'evacuation', 'notArrived'] as const) {
      const res = await operator.get<ErrorResponse>(`/reports/${type}`, { archive: '1' });
      expect([type, res.status]).toEqual([type, 400]);
      expect(res.body.fieldErrors?.archive).toBe(REPORT_ARCHIVE_UNSUPPORTED);
    }
    expect((await operator.get(`/reports/presence`, { archive: '0' })).status).toBe(200);
    expect((await operator.get<ErrorResponse>(`/reports/passages`, { archive: 'yes' })).body.fieldErrors?.archive).toBeDefined();
  });

  it('подзаголовок PDF с галочкой содержит строку архива', async () => {
    const reports = e2e.get(ReportsService);
    const subtitleOf = (archive: '0' | '1') =>
      reports.document(
        'passages',
        reportQuerySchema.parse({ ...ARCHIVED_JUNE, archive }),
        async (result) => result.subtitle,
      );
    expect(await subtitleOf('1')).toContain(REPORT_MESSAGES.subtitleWithArchive);
    expect(await subtitleOf('0')).not.toContain(REPORT_MESSAGES.subtitleWithArchive);

    // И в самом документе: POST …/pdf строится тем же подзаголовком.
    const pdf = await operator.raw(`/reports/passages/pdf?${new URLSearchParams({ ...ARCHIVED_JUNE, archive: '1' })}`, {
      method: 'POST',
    });
    expect(pdf.status).toBe(200);
  });

  it('набор с includeArchive → archive=1; у отчёта «на сейчас» галочка отбрасывается', async () => {
    const saved = await operator.post<ReportPreset>('/report-presets', {
      name: 'Июнь с архивом',
      reportType: 'passages',
      period: 'custom',
      from: '2025-06-01',
      to: '2025-06-30',
      includeArchive: true,
    });
    expect(saved.status).toBe(201);
    expect(saved.body.includeArchive).toBe(true);
    expect(presetToReportQuery(saved.body).archive).toBe(true);
    const stored = await e2e.prisma.reportPreset.findUniqueOrThrow({ where: { id: saved.body.id } });
    expect(stored.includeArchive).toBe(true);

    // Снять галочку — изменение набора (строка аудита), а не «без изменений».
    const auditBefore = await e2e.prisma.event.count({ where: { type: 'reportPreset.updated' } });
    const unchecked = await operator.put<ReportPreset>(`/report-presets/${saved.body.id}`, {
      name: 'Июнь с архивом',
      reportType: 'passages',
      period: 'custom',
      from: '2025-06-01',
      to: '2025-06-30',
      includeArchive: false,
    });
    expect(unchecked.status).toBe(200);
    expect(unchecked.body.includeArchive).toBe(false);
    expect(await e2e.prisma.event.count({ where: { type: 'reportPreset.updated' } })).toBe(auditBefore + 1);

    const presence = await operator.post<ReportPreset>('/report-presets', {
      name: 'Кто внутри',
      reportType: 'presence',
      includeArchive: true,
    });
    expect(presence.status).toBe(201);
    expect(presence.body.includeArchive).toBe(false);
    expect(presetToReportQuery(presence.body).archive).toBe(false);
  });
});
