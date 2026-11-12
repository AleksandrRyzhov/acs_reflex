import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  presetToReportQuery,
  zonedInstant,
  type ErrorResponse,
  type ReportPreset,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const TEXT = REPORT_MESSAGES.lateness;

/** Неделя сентября 2025 — с понедельника 01.09 по воскресенье 07.09: всегда в прошлом. */
const PERIOD = { period: 'custom', from: '2025-09-01', to: '2025-09-07' };

/**
 * «Опоздания и ранние уходы» — `GET /reports/lateness` (шаг 155): тот же
 * расчёт, что у табеля; график, назначение и проходы — подготовкой БД.
 */
describe('Отчёт «Опоздания и ранние уходы» — GET /reports/lateness (e2e)', () => {
  let e2e: E2eApp;
  let accountant: E2eClient;
  let departmentId: string;
  let ivanov: string;
  let petrov: string;
  let serial = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-lateness', {
      override: (builder) => builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ),
    });
    accountant = await e2e.operator(['reports.timesheet']);

    // Пятидневка 09:00–18:00, перерыв час, допуски 5 минут.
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
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Опоздания', slot: 45 } })).id;
    const persona = async (lastName: string, firstName: string) =>
      (
        await e2e.prisma.persona.create({
          data: {
            lastName,
            firstName,
            middleName: null,
            searchName: `${lastName} ${firstName}`.toLowerCase(),
            departmentId,
            accessGroupId: groupId,
          },
        })
      ).id;
    ivanov = await persona('Иванов', 'Иван');
    petrov = await persona('Петров', 'Пётр');
    const sidorov = await persona('Сидоров', 'Семён');

    // Иванов: пн — опоздание 7 мин; вт — ранний уход 30 мин; ср — опоздание 1 ч 05 мин; чт — прогул; пт — вовремя.
    await day(ivanov, '2025-09-01', 9 * 60 + 7, 18 * 60);
    await day(ivanov, '2025-09-02', 8 * 60 + 55, 17 * 60 + 30);
    await day(ivanov, '2025-09-03', 10 * 60 + 5, 18 * 60);
    await day(ivanov, '2025-09-05', 9 * 60, 18 * 60);
    // Петров: пн — 3 мин (в пределах допуска), вт — опоздание 6 мин; остальные дни — вовремя.
    await day(petrov, '2025-09-01', 9 * 60 + 3, 18 * 60);
    await day(petrov, '2025-09-02', 9 * 60 + 6, 18 * 60);
    for (const date of ['2025-09-03', '2025-09-04', '2025-09-05']) await day(petrov, date, 9 * 60, 18 * 60);
    // Сидоров: каждый день вовремя — в разделе «По сотрудникам» его нет.
    for (const date of ['2025-09-01', '2025-09-02', '2025-09-03', '2025-09-04', '2025-09-05']) {
      await day(sidorov, date, 8 * 60 + 50, 18 * 60 + 10);
    }
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function day(personaId: string, date: string, inMinute: number, outMinute: number): Promise<void> {
    const moves = [
      { at: zonedInstant(date, inMinute, TZ), from: null, to: 1 },
      { at: zonedInstant(date, outMinute, TZ), from: 1, to: null },
    ];
    await e2e.get(EventsPartitionService).ensurePartitionsFor(moves.map((move) => move.at));
    await e2e.prisma.event.createMany({
      data: moves.map((move) => ({
        occurredAt: move.at,
        deviceId: crypto.randomUUID(),
        deviceNameSnapshot: 'Проходная',
        serialNo: BigInt(++serial),
        major: FACE_ACCESS.major,
        minor: FACE_ACCESS.minor,
        kind: isapiEventKind(FACE_ACCESS.major, FACE_ACCESS.minor),
        receivedAt: move.at,
        personaId,
        departmentId,
        fromTerritoryId: move.from,
        toTerritoryId: move.to,
      })),
    });
  }

  const report = (query: Record<string, string>, client = accountant) =>
    client.get<ReportResult & ErrorResponse>('/reports/lateness', { ...PERIOD, departments: departmentId, ...query });

  const sections = (result: ReportResult) => result.sections as ReportTableSection[];

  it('случаи и сводка по сценарию', async () => {
    const res = await report({});
    expect(res.status).toBe(200);
    const result = res.body;
    expect(result.title).toBe(REPORT_MESSAGES.types.lateness.title);
    expect(result.orientation).toBe('portrait');

    const [personas, cases] = sections(result);
    expect(personas!.title).toBe(TEXT.sections.personas);
    // По сумме опозданий: Иванов (7 + 65 мин), Петров (6 мин); Сидоров без случаев — нет.
    expect(personas!.rows.map((row) => row.cells.persona!.text)).toEqual(['Иванов Иван', 'Петров Пётр']);
    const first = personas!.rows[0]!.cells;
    expect(first.persona!.link).toEqual({ kind: 'persona', personaId: ivanov });
    expect(first.lateCount!.text).toBe('2');
    expect(first.lateTotal!.text).toBe('1:12');
    expect(first.earlyCount!.text).toBe('1');
    expect(first.earlyTotal!.text).toBe('0:30');
    expect(first.absent!.text).toBe('1');
    // Тройка с наибольшей суммой опозданий — красная.
    expect(first.lateTotal!.tone).toBe('danger');
    expect(personas!.rows[1]!.cells.lateTotal).toMatchObject({ text: '0:06', tone: 'danger' });

    expect(cases!.title).toBe(TEXT.sections.cases);
    expect(
      cases!.rows.map((row) => [row.cells.date!.sort, row.cells.persona!.text, row.cells.what!.text, row.cells.planned!.text, row.cells.actual!.text, row.cells.by!.text]),
    ).toEqual([
      ['2025-09-01', 'Иванов Иван', TEXT.kinds.late, '09:00', '09:07', '7 мин'],
      ['2025-09-02', 'Петров Пётр', TEXT.kinds.late, '09:00', '09:06', '6 мин'],
      ['2025-09-02', 'Иванов Иван', TEXT.kinds.early, '18:00', '17:30', '30 мин'],
      ['2025-09-03', 'Иванов Иван', TEXT.kinds.late, '09:00', '10:05', '1 ч 05 мин'],
    ]);
    expect(cases!.rows[0]!.cells.date!.link).toMatchObject({ kind: 'journal', personaId: ivanov });

    // Опозданий 3, опаздывали двое, среднее (7 + 6 + 65) / 3 = 26 мин, ранних уходов 1.
    expect(result.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      [TEXT.kpis.late, '3'],
      [TEXT.kpis.latePersonas, '2'],
      [TEXT.kpis.averageLate, '26 мин'],
      [TEXT.kpis.early, '1'],
    ]);
    expect(result.notes[0]).toEqual({ tone: 'info', text: TEXT.toleranceNote });
    expect(result.rowCount).toBe(4);
  });

  it('порог отсекает короткие опоздания в обоих разделах', async () => {
    const res = await report({ threshold: '10' });
    expect(res.status).toBe(200);
    const [personas, cases] = sections(res.body);

    // Петров опоздал только на 6 мин — его нет нигде; у Иванова осталось опоздание 1 ч 05 мин и уход на 30 мин.
    expect(personas!.rows.map((row) => row.cells.persona!.text)).toEqual(['Иванов Иван']);
    expect(personas!.rows[0]!.cells.lateCount!.text).toBe('1');
    expect(personas!.rows[0]!.cells.lateTotal!.text).toBe('1:05');
    expect(cases!.rows.map((row) => row.cells.by!.text)).toEqual(['30 мин', '1 ч 05 мин']);
    expect(res.body.kpis[0]!.value).toBe('1');
    expect(res.body.subtitle).toContain(TEXT.thresholdLine(10));

    // Порог вне 0..600 — 400.
    expect((await report({ threshold: '601' })).status).toBe(400);
  });

  it('без reports.timesheet — 403', async () => {
    const viewer = await e2e.operator(['reports.view']);
    expect((await report({}, viewer)).status).toBe(403);
    expect((await viewer.raw('/reports/lateness/pdf', { method: 'POST' })).status).toBe(403);
    expect((await e2e.anonymous().get('/reports/lateness')).status).toBe(401);
  });

  it('сохранённый набор хранит порог', async () => {
    const created = await accountant.post<ReportPreset>('/report-presets', {
      name: 'Опоздания от 15 минут',
      reportType: 'lateness',
      period: 'lastMonth',
      threshold: 15,
    });
    expect(created.status).toBe(201);
    expect(created.body.threshold).toBe(15);
    expect((await accountant.get<ReportPreset>(`/report-presets/${created.body.id}`)).body.threshold).toBe(15);
    expect(presetToReportQuery(created.body).threshold).toBe(15);

    // Изменение порога — изменение набора.
    const updated = await accountant.put<ReportPreset>(`/report-presets/${created.body.id}`, {
      name: 'Опоздания от 15 минут',
      reportType: 'lateness',
      period: 'lastMonth',
      threshold: 20,
    });
    expect(updated.body.threshold).toBe(20);

    // У отчёта без поля «порог» он не хранится.
    const passages = await accountant.post<ReportPreset>('/report-presets', {
      name: 'Проходы с порогом',
      reportType: 'passages',
      threshold: 15,
    });
    expect(passages.status).toBe(201);
    expect(passages.body.threshold).toBe(0);
  });
});
