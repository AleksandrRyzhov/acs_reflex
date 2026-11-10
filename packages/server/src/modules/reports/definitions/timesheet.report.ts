import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  datesBetween,
  formatHoursMinutes,
  formatReportCount,
  type HolidayKind,
  type ReportColumn,
  type ReportResult,
  type ReportRow,
} from '@reflex/shared';
import { cooperativeMap } from '../../../common/async/cooperative-map';
import { fromDbDate } from '../../../common/time/date-only';
import type { PrismaLike } from '../../../database/transaction.types';
import { DevicesRepository } from '../../devices/devices.repository';
import { HolidaysRepository } from '../../work-time/holidays.repository';
import {
  attendanceKpis,
  attendanceNotes,
  byDepartment,
  gridDayCell,
  isCalendarDayOff,
  type CalendarDay,
} from '../attendance/attendance-cells';
import { AttendanceLoader } from '../attendance/attendance-loader';
import type { ReportContext, ReportDefinition } from '../report-definition';

const TEXT = REPORT_MESSAGES.timesheet;

/** Ключ колонки дня — дата: строки ячеек по ней. */
const dayKey = (date: string) => `d${date}`;

/**
 * «Табель» (шаг 154): месяц сеткой — строка на сотрудника, колонка на день,
 * итоги справа. Расчёт — `AttendanceLoader` (`computeAttendance`), строки —
 * по подразделениям, внутри — по ФИО. Серые заголовки — выходные и праздники
 * по производственному календарю.
 */
@Injectable()
export class TimesheetReport implements ReportDefinition<'timesheet'> {
  readonly type = 'timesheet' as const;

  constructor(
    private readonly loader: AttendanceLoader,
    private readonly holidays: HolidaysRepository,
    private readonly devices: DevicesRepository,
  ) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx, period, timeZone } = ctx;
    const attendance = await this.loader.load(tx, {
      personaScope: { personaIds: ctx.query.personas, departmentIds: ctx.scope.departmentIds },
      period,
      now: ctx.now,
      timeZone,
      source: ctx.eventsSource,
    });
    const calendar = await loadCalendar(this.holidays, tx, period.from, period.to);
    const exitButtonOnlyDoors = (await this.devices.findExitButtonOnlyDoors(tx)).map((door) => door.name);

    const dates = datesBetween(period.from, period.to);
    const columns: ReportColumn[] = [
      { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 6 },
      ...dates.map(
        (date): ReportColumn => ({
          key: dayKey(date),
          title: TEXT.dayTitle(date),
          kind: 'status',
          align: 'center',
          weight: 1,
          ...(isCalendarDayOff(date, calendar.get(date)) && { headerTone: 'muted' as const }),
        }),
      ),
      { key: 'workedDays', title: TEXT.columns.workedDays, kind: 'number', weight: 2 },
      { key: 'hours', title: TEXT.columns.hours, kind: 'duration', weight: 2 },
      { key: 'late', title: TEXT.columns.late, kind: 'number', weight: 2 },
      { key: 'absent', title: TEXT.columns.absent, kind: 'number', weight: 2 },
    ];

    const groups = byDepartment(attendance);
    // Тысяча строк по 35 ячеек — больше секунды JS: по сотруднику, с паузами для
    // цикла событий (как расчёт дней в AttendanceLoader).
    const dataRows = await cooperativeMap(groups.flat(), (item): ReportRow => {
      const { persona, summary } = item;
      return {
        kind: 'data',
        cells: {
          persona: { text: persona.name, sort: persona.name, link: { kind: 'persona', personaId: persona.id } },
          ...Object.fromEntries(item.days.map((day, index) => [dayKey(day.date), gridDayCell(item, index, calendar, timeZone)])),
          workedDays: { text: formatReportCount(summary.workedDays), sort: summary.workedDays },
          hours: { text: formatHoursMinutes(summary.workedMinutes), sort: summary.workedMinutes },
          late: {
            text: formatReportCount(summary.lateCount),
            sort: summary.lateCount,
            ...(summary.lateCount > 0 && { tone: 'warning' as const }),
          },
          absent: {
            text: formatReportCount(summary.absentDays),
            sort: summary.absentDays,
            ...(summary.absentDays > 0 && { tone: 'danger' as const }),
          },
        },
      };
    });
    let next = 0;
    const rows = groups.flatMap((group): ReportRow[] => [
      {
        kind: 'group',
        title: REPORT_MESSAGES.attendance.departmentGroup(group[0]!.persona.departmentName, group.length),
        cells: {},
      },
      ...dataRows.slice(next, (next += group.length)),
    ]);

    return {
      reportType: 'timesheet',
      title: REPORT_MESSAGES.types.timesheet.title,
      subtitle: ctx.subtitle,
      period: { from: period.from, to: period.to },
      generatedAt: ctx.now.toISOString(),
      orientation: REPORT_CATALOG.timesheet.orientation,
      kpis: attendanceKpis(attendance),
      sections: [{ kind: 'table', id: 'timesheet', columns, rows }],
      notes: [
        { tone: 'info', text: REPORT_MESSAGES.attendance.legendNote },
        ...attendanceNotes(attendance, exitButtonOnlyDoors),
      ],
      truncated: false,
      rowCount: attendance.length,
    };
  }
}

/** Производственный календарь периода: дата → вид и название. */
export async function loadCalendar(
  holidays: HolidaysRepository,
  db: PrismaLike,
  from: string,
  to: string,
): Promise<Map<string, CalendarDay>> {
  const rows = await holidays.findBetween(db, from, to);
  // Значения ограничены CHECK в БД — приведение к литералу безопасно.
  return new Map(rows.map((row) => [fromDbDate(row.date)!, { kind: row.kind as HolidayKind, name: row.name }]));
}
