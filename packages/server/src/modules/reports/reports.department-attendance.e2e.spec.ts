import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  formatPercent,
  zonedInstant,
  type ErrorResponse,
  type ReportChartSection,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_CLOCK, REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const TEXT = REPORT_MESSAGES.departmentAttendance;

/** Неделя сентября 2025 — с понедельника 01.09 по воскресенье 07.09; «сейчас» — после неё. */
const PERIOD = { period: 'custom', from: '2025-09-01', to: '2025-09-07' };
const NOW = zonedInstant('2025-09-08', 12 * 60, TZ);
const day = (date: string) => `d${date}`;

/**
 * «Посещаемость подразделений» — `GET /reports/departmentAttendance` (шаг 156).
 *
 * Склад — 4 человека, Офис — 1. Пн — пришли все; вт–ср у Склад-4 отпуск;
 * ср и чт Склад-3 прогуливает; пт пришёл только Склад-1, Офис-1 прогуливает.
 */
describe('Отчёт «Посещаемость подразделений» — GET /reports/departmentAttendance (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  let warehouse: string;
  let serial = 0;
  let result: ReportResult;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-department-attendance', {
      override: (builder) =>
        builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ).overrideProvider(REPORT_CLOCK).useValue(() => NOW),
    });
    viewer = await e2e.operator(['reports.view']);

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
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Посещаемость', slot: 48 } })).id;
    const department = async (name: string) => {
      const id = (await e2e.prisma.department.create({ data: { name, parentId: null, depth: 0 } })).id;
      await e2e.prisma.departmentWorkSchedule.create({
        data: { departmentId: id, validFrom: toDbDate('2025-01-01'), workScheduleId: weekly.id },
      });
      return id;
    };
    const persona = async (lastName: string, departmentId: string) =>
      (
        await e2e.prisma.persona.create({
          data: { lastName, firstName: 'Тест', middleName: null, searchName: lastName.toLowerCase(), departmentId, accessGroupId: groupId },
        })
      ).id;

    warehouse = await department('Склад');
    const office = await department('Офис');
    const [w1, w2, w3, w4] = [
      await persona('Склад-1', warehouse),
      await persona('Склад-2', warehouse),
      await persona('Склад-3', warehouse),
      await persona('Склад-4', warehouse),
    ];
    const o1 = await persona('Офис-1', office);
    await e2e.prisma.absence.create({
      data: { personaId: w4, kind: 'vacation', dateFrom: toDbDate('2025-09-02'), dateTo: toDbDate('2025-09-03') },
    });

    const came: Record<string, string[]> = {
      '2025-09-01': [w1, w2, w3, w4, o1],
      '2025-09-02': [w1, w2, w3, o1],
      '2025-09-03': [w1, w2, o1],
      '2025-09-04': [w1, w2, w4, o1],
      '2025-09-05': [w1],
    };
    for (const [date, personas] of Object.entries(came)) {
      for (const personaId of personas) await workday(personaId, date);
    }

    const res = await viewer.get<ReportResult & ErrorResponse>('/reports/departmentAttendance', PERIOD);
    expect(res.status).toBe(200);
    result = res.body;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function workday(personaId: string, date: string): Promise<void> {
    const moves = [
      { at: zonedInstant(date, 9 * 60, TZ), from: null, to: 1 },
      { at: zonedInstant(date, 18 * 60, TZ), from: 1, to: null },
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
        fromTerritoryId: move.from,
        toTerritoryId: move.to,
      })),
    });
  }

  const table = () => result.sections.find((section) => section.kind === 'table') as ReportTableSection;
  const chart = () => result.sections.find((section) => section.kind === 'chart') as ReportChartSection;
  const row = (name: string) => table().rows.find((item) => item.cells.department!.text === name)!;

  it('явка = пришли / запланированные, отпуск не снижает явку', () => {
    expect(result.orientation).toBe('landscape');
    expect(table().rows.map((item) => [item.kind, item.cells.department!.text, item.cells.personas!.text])).toEqual([
      ['data', 'Офис', '1'],
      ['data', 'Склад', '4'],
      ['total', TEXT.total, '5'],
    ]);

    const cells = row('Склад').cells;
    // Вт: Склад-4 в отпуске — запланировано 3, пришли 3 — 100 %, а не 75 %.
    expect(cells[day('2025-09-02')]).toMatchObject({ text: formatPercent(100), hint: 'пришли 3 из 3, в отпуске 1' });
    // Ср: отпуск и прогул — 2 из 3.
    expect(cells[day('2025-09-03')]).toMatchObject({ text: formatPercent(67), hint: 'пришли 2 из 3, в отпуске 1, прогулов 1' });
    expect(cells[day('2025-09-05')]!.text).toBe(formatPercent(25));
    // Средняя — по всем дням: пришли 13 из 18.
    expect(cells.average!.text).toBe(formatPercent(72));
    // Итог — по всему отбору: 17 из 23.
    expect(row(TEXT.total).cells.average!.text).toBe(formatPercent(74));

    expect(result.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      [TEXT.kpis.average, formatPercent(74)],
      [TEXT.kpis.worst, TEXT.worstValue(20, '2025-09-05')],
      [TEXT.kpis.absent, '6'],
      [TEXT.kpis.absence, '2'],
    ]);
  });

  it('день без запланированных — «—»', () => {
    for (const date of ['2025-09-06', '2025-09-07']) {
      expect(row('Склад').cells[day(date)]).toMatchObject({ text: REPORT_MESSAGES.empty, sort: null, tone: 'muted' });
    }
    const saturday = chart().bars[5]!;
    expect(saturday).toMatchObject({ label: '06.09', value: 0, tone: 'muted' });
    expect(saturday.hint).toContain(TEXT.noPlannedHint);
  });

  it('раздел chart с тонами по порогам', () => {
    const section = chart();
    expect(section).toMatchObject({ kind: 'chart', title: TEXT.chartTitle, unit: '%', target: 90 });
    expect(result.sections.map((item) => item.kind)).toEqual(['chart', 'table']);
    // Столбец на день по всему отбору: 5/5, 4/4, 3/4, 4/5, 1/5, выходные.
    expect(section.bars.map((bar) => [bar.label, bar.value, bar.tone ?? 'default'])).toEqual([
      ['01.09', 100, 'default'],
      ['02.09', 100, 'default'],
      ['03.09', 75, 'warning'],
      ['04.09', 80, 'warning'],
      ['05.09', 20, 'danger'],
      ['06.09', 0, 'muted'],
      ['07.09', 0, 'muted'],
    ]);
    expect(section.bars[2]!.hint).toBe(TEXT.barHint('2025-09-03', 2, `${formatPercent(75)}, пришли 3 из 4, в отпуске 1, прогулов 1`));
    // В таблице — те же пороги: 67 % и 25 % — danger, 75 % — warning, 100 % — без тона.
    const cells = row('Склад').cells;
    expect([day('2025-09-01'), day('2025-09-03'), day('2025-09-04'), day('2025-09-05')].map((key) => cells[key]!.tone)).toEqual([
      undefined,
      'danger',
      'warning',
      'danger',
    ]);
  });

  it('право reports.view, подразделения сужают, период до 31 дня', async () => {
    expect((await e2e.operator(['journal.view']).then((client) => client.get('/reports/departmentAttendance', PERIOD))).status).toBe(403);
    const narrowed = await viewer.get<ReportResult>('/reports/departmentAttendance', { ...PERIOD, departments: warehouse });
    const rows = (narrowed.body.sections.find((section) => section.kind === 'table') as ReportTableSection).rows;
    expect(rows.map((item) => item.cells.department!.text)).toEqual(['Склад', TEXT.total]);
    expect((await viewer.get('/reports/departmentAttendance', { period: 'custom', from: '2025-08-01', to: '2025-09-07' })).status).toBe(400);
  });
});
