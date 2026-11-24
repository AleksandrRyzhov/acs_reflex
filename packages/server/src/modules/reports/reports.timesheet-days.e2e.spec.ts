import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES, zonedInstant, type ReportResult, type ReportTableSection } from '@reflex/shared';
import { toDbDate } from '../../common/time/date-only';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { EventsPartitionService } from '../events/events-partition.service';
import { REPORT_TIME_ZONE } from './report-definition';
import { isapiEventKind } from '../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const FACE_ACCESS = { major: 0x5, minor: 0x4b };
const T = REPORT_MESSAGES.timesheetDays;

/**
 * «Табель по дням» — `GET /reports/timesheetDays` (шаг 154): тот же расчёт,
 * что у сетки, — строка-группа сотрудника, строки дней и «Итого».
 */
describe('Отчёт «Табель по дням» — GET /reports/timesheetDays (e2e)', () => {
  let e2e: E2eApp;
  let accountant: E2eClient;
  let personaId: string;
  let serial = 0;

  beforeAll(async () => {
    e2e = await createE2eApp('reports-timesheet-days', {
      override: (builder) => builder.overrideProvider(REPORT_TIME_ZONE).useValue(TZ),
    });
    accountant = await e2e.operator(['reports.timesheet']);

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
    const departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Табель', slot: 45 } })).id;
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
    await e2e.prisma.personaWorkSchedule.create({
      data: { personaId, validFrom: toDbDate('2025-01-01'), workScheduleId: weekly.id },
    });

    // Пн — вовремя; вт — опоздание и ранний уход; ср — вход без выхода; чт и пт — прогулы.
    await passage('2025-09-01', 8 * 60 + 55, 'in');
    await passage('2025-09-01', 18 * 60 + 5, 'out');
    await passage('2025-09-02', 9 * 60 + 7, 'in');
    await passage('2025-09-02', 17 * 60 + 30, 'out');
    await passage('2025-09-03', 9 * 60, 'in');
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
          fromTerritoryId: direction === 'in' ? null : 1,
          toTerritoryId: direction === 'in' ? 1 : null,
        },
      ],
    });
  }

  it('строки дней и итог сотрудника', async () => {
    const res = await accountant.get<ReportResult>('/reports/timesheetDays', {
      period: 'custom',
      from: '2025-09-01',
      to: '2025-09-07',
      personas: personaId,
    });
    expect(res.status).toBe(200);
    const result = res.body;
    expect(result.orientation).toBe('portrait');

    const table = result.sections[0] as ReportTableSection;
    expect(table.rows.map((row) => row.kind)).toEqual(['group', 'data', 'data', 'data', 'data', 'data', 'data', 'data', 'total']);
    expect(table.rows[0]!.title).toBe(T.personaGroup('Иванов И. П.', 'Склад'));

    const text = (index: number, key: string) => table.rows[index]!.cells[key]?.text;
    // Пн.
    expect(text(1, 'date')).toBe('01.09.2025, пн');
    expect(text(1, 'plan')).toBe('09:00–18:00');
    expect(text(1, 'firstIn')).toBe('08:55');
    expect(text(1, 'lastOut')).toBe('18:05');
    expect(text(1, 'worked')).toBe('8:10');
    expect(text(1, 'late')).toBe('');
    // Вт: опоздание 7 мин, ранний уход 30 мин.
    expect(text(2, 'worked')).toBe('7:23');
    expect(table.rows[2]!.cells.late).toMatchObject({ text: '0:07', tone: 'warning' });
    expect(table.rows[2]!.cells.earlyLeave).toMatchObject({ text: '0:30', tone: 'warning' });
    // Ср: вход без выхода — время неизвестно.
    expect(table.rows[3]!.cells.worked).toMatchObject({ text: '?', tone: 'warning' });
    expect(text(3, 'marks')).toBe('нет выхода');
    // Чт — прогул; сб — выходной.
    expect(table.rows[4]!.cells.marks).toMatchObject({ text: 'прогул', tone: 'danger' });
    expect(text(6, 'plan')).toBe('выходной');

    // Итог: норма пятидневки 5 × 8:00, отработано 8:10 + 7:23 (ср — неизвестно), явки пн–ср, прогулы чт и пт.
    const total = table.rows[8]!.cells;
    expect(total.date!.text).toBe(T.total);
    expect(total.plan!.text).toBe('норма 40:00');
    expect(total.worked!.text).toBe('15:33');
    expect(total.late!.text).toBe('0:07');
    expect(total.earlyLeave!.text).toBe('0:30');
    expect(total.marks!.text).toBe(T.totalMarks(3, 2));
    expect(result.rowCount).toBe(7);
  });
});
