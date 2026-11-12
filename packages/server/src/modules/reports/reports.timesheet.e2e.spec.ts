import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  REPORT_MESSAGES,
  zonedInstant,
  type ErrorResponse,
  type ReportResult,
  type ReportTableSection,
} from '@reflex/shared';
import { PDFDocument } from 'pdf-lib';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const A = REPORT_MESSAGES.attendance;

/** Неделя сентября 2025 — с понедельника 01.09 по воскресенье 07.09: всегда в прошлом. */
const PERIOD = { period: 'custom', from: '2025-09-01', to: '2025-09-07' };

/**
 * «Табель» — `GET /reports/timesheet` (шаг 154): сетка месяца на расчёте
 * `computeAttendance`. Графики, назначения, праздники, отсутствия и проходы —
 * подготовкой БД.
 */
describe('Отчёт «Табель» — GET /reports/timesheet (e2e)', () => {
  let e2e: E2eApp;
  let accountant: E2eClient;
  let departmentId: string;
  let personaId: string;
  let serial = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-timesheet', {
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
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Табель', slot: 44 } })).id;
    personaId = (
      await e2e.prisma.persona.create({
        data: {
          lastName: 'Иванов',
          firstName: 'Иван',
          middleName: 'Петрович',
          searchName: 'иванов иван петрович',
          departmentId,
          accessGroupId: groupId,
        },
      })
    ).id;

    // Пн — вовремя; вт — опоздание 7 мин; ср — праздник; чт — прогул; пт — отпуск; сб, вс — выходные.
    await passage('2025-09-01', 8 * 60 + 55, 'in');
    await passage('2025-09-01', 18 * 60 + 5, 'out');
    await passage('2025-09-02', 9 * 60 + 7, 'in');
    await passage('2025-09-02', 18 * 60, 'out');
    await e2e.prisma.holiday.create({ data: { date: toDbDate('2025-09-03'), kind: 'holiday', name: 'Тестовый праздник' } });
    await e2e.prisma.absence.create({
      data: { personaId, kind: 'vacation', dateFrom: toDbDate('2025-09-05'), dateTo: toDbDate('2025-09-05') },
    });
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function passage(date: string, minuteOfDay: number, direction: 'in' | 'out'): Promise<void> {
    const occurredAt = zonedInstant(date, minuteOfDay, TZ);
    await e2e.get(EventsPartitionService).ensurePartitionsFor([occurredAt]);
    await e2e.prisma.event.createMany({
      data: [
        {
          occurredAt,
          deviceId: crypto.randomUUID(),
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
        },
      ],
    });
  }

  const report = (query: Record<string, string>, client = accountant) =>
    client.get<ReportResult & ErrorResponse>('/reports/timesheet', { ...PERIOD, ...query });

  it('без reports.timesheet — 403 (с reports.view)', async () => {
    const viewer = await e2e.operator(['reports.view']);
    expect((await report({}, viewer)).status).toBe(403);
    expect((await viewer.raw('/reports/timesheet/pdf', { method: 'POST' })).status).toBe(403);
    expect((await e2e.anonymous().get('/reports/timesheet')).status).toBe(401);
  });

  it('сетка: буквы и часы по сценарию — пятидневка, опоздание, отпуск, праздник, прогул', async () => {
    const res = await report({ departments: departmentId });
    expect(res.status).toBe(200);
    const result = res.body;
    expect(result.title).toBe(REPORT_MESSAGES.types.timesheet.title);
    expect(result.orientation).toBe('landscape');

    const table = result.sections[0] as ReportTableSection;
    expect(table.columns.map((column) => column.title)).toEqual([
      'Сотрудник',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      'Дней',
      'Часов',
      'Опозд.',
      'Прогул',
    ]);
    // Серые заголовки — праздник (ср) и выходные (сб, вс) по календарю.
    expect(table.columns.filter((column) => column.headerTone === 'muted').map((column) => column.title)).toEqual(['3', '6', '7']);

    expect(table.rows[0]).toMatchObject({ kind: 'group', title: A.departmentGroup('Склад', 1) });
    const cells = table.rows[1]!.cells;
    const day = (date: string) => cells[`d${date}`]!;
    expect(cells.persona!.text).toBe('Иванов Иван Петрович');

    // Пн: 08:55–18:05 минус перерыв — 8:10.
    expect(day('2025-09-01')).toMatchObject({ text: '8:10', tone: 'default' });
    expect(day('2025-09-01').hint).toBe('пришёл 08:55, ушёл 18:05');
    expect(day('2025-09-01').link).toMatchObject({ kind: 'journal', personaId });
    // Вт: 09:07–18:00 — 7:53, опоздание 7 мин.
    expect(day('2025-09-02')).toMatchObject({ text: '7:53', tone: 'warning' });
    expect(day('2025-09-02').hint).toBe('пришёл 09:07 (опоздание 7 мин), ушёл 18:00');
    expect(day('2025-09-03')).toMatchObject({ text: A.dayOffCode, tone: 'muted', hint: 'Тестовый праздник' });
    expect(day('2025-09-04')).toMatchObject({ text: A.absentCode, tone: 'danger', hint: A.absentHint });
    expect(day('2025-09-05')).toMatchObject({ text: 'ОТ', tone: 'muted', hint: A.absenceHint('vacation', '2025-09-05', '2025-09-05') });
    expect(day('2025-09-06')).toMatchObject({ text: A.dayOffCode, tone: 'muted', hint: A.dayOffHint });
    expect(day('2025-09-07')).toMatchObject({ text: A.dayOffCode, tone: 'muted' });

    expect(cells.workedDays!.text).toBe('2');
    expect(cells.hours!.text).toBe('16:03');
    expect(cells.late).toMatchObject({ text: '1', tone: 'warning' });
    expect(cells.absent).toMatchObject({ text: '1', tone: 'danger' });

    expect(result.kpis.map((kpi) => kpi.value)).toEqual(['1', '16:03', '1', '1']);
    expect(result.notes[0]).toEqual({ tone: 'info', text: A.legendNote });
    expect(result.rowCount).toBe(1);
  });

  it('период 32 дня — 400', async () => {
    const res = await report({ from: '2025-08-01', to: '2025-09-01' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('reports.periodTooLong');
    expect(res.body.fieldErrors).toHaveProperty('period');

    // 31 день — можно; без периода — этот месяц (умолчание табеля).
    expect((await report({ from: '2025-08-01', to: '2025-08-31' })).status).toBe(200);
    const byDefault = await accountant.get<ReportResult>('/reports/timesheet');
    expect(byDefault.status).toBe(200);
    expect(byDefault.body.period!.from.slice(8)).toBe('01');
  });

  it('PDF выгружается, альбомный', async () => {
    const query = new URLSearchParams({ ...PERIOD, departments: departmentId }).toString();
    const res = await accountant.raw(`/reports/timesheet/pdf?${query}`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');

    const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
    expect(pdf.getTitle()).toBe(REPORT_MESSAGES.types.timesheet.title);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
  });
});
