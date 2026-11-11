import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatHoursMinutes,
  formatTimeOfDay,
  isoWeekday,
  type AttendanceDay,
  type AttendanceDayPlan,
  type ReportCell,
  type ReportColumn,
  type ReportNote,
  type ReportResult,
  type ReportRow,
} from '@reflex/shared';
import { DevicesRepository } from '../../devices/devices.repository';
import { HolidaysRepository } from '../../work-time/holidays.repository';
import {
  attendanceKpis,
  attendanceNotes,
  byDepartment,
  dayJournalLink,
  dayMarks,
  localTime,
  workedText,
  workedTone,
  type CalendarDay,
} from '../attendance/attendance-cells';
import { AttendanceLoader, type PersonaAttendance } from '../attendance/attendance-loader';
import type { ReportContext, ReportDefinition } from '../report-definition';
import { loadCalendar } from './timesheet.report';

const TEXT = REPORT_MESSAGES.timesheetDays;
const DAY = REPORT_MESSAGES.attendance;
const MINUTES_PER_DAY = 1440;

const COLUMNS: readonly ReportColumn[] = [
  { key: 'date', title: TEXT.columns.date, kind: 'date', weight: 3 },
  { key: 'plan', title: TEXT.columns.plan, kind: 'text', weight: 3 },
  { key: 'firstIn', title: TEXT.columns.firstIn, kind: 'time', weight: 2 },
  { key: 'lastOut', title: TEXT.columns.lastOut, kind: 'time', weight: 2 },
  { key: 'worked', title: TEXT.columns.worked, kind: 'duration', weight: 2 },
  { key: 'late', title: TEXT.columns.late, kind: 'duration', weight: 2 },
  { key: 'earlyLeave', title: TEXT.columns.earlyLeave, kind: 'duration', weight: 2 },
  { key: 'marks', title: TEXT.columns.marks, kind: 'text', weight: 5 },
];

/**
 * «Табель по дням» (шаг 154): тот же расчёт, что у сетки, — подробно по
 * каждому дню сотрудника. Строка-группа на сотрудника, строки дней, строка
 * «Итого». Лимит строк — на строки дней: сверх — `truncated`.
 */
@Injectable()
export class TimesheetDaysReport implements ReportDefinition<'timesheetDays'> {
  readonly type = 'timesheetDays' as const;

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

    const rows: ReportRow[] = [];
    let left = ctx.rowLimit;
    for (const item of byDepartment(attendance).flat()) {
      if (left === 0) break;
      rows.push({ kind: 'group', title: TEXT.personaGroup(item.persona.shortName, item.persona.departmentName), cells: {} });
      const shown = item.days.slice(0, left);
      shown.forEach((day, index) => rows.push(dayRow(item, day, item.plans[index]!, calendar, timeZone)));
      left -= shown.length;
      // Итог — только у сотрудника, чьи дни показаны целиком.
      if (shown.length === item.days.length) rows.push(totalRow(item));
    }
    const dayRows = ctx.rowLimit - left;
    const truncated = dayRows < attendance.reduce((sum, item) => sum + item.days.length, 0);

    const notes: ReportNote[] = attendanceNotes(attendance, exitButtonOnlyDoors);
    if (truncated) notes.push({ tone: 'warning', text: TEXT.truncatedNote(ctx.rowLimit) });

    return {
      reportType: 'timesheetDays',
      title: REPORT_MESSAGES.types.timesheetDays.title,
      subtitle: ctx.subtitle,
      period: { from: period.from, to: period.to },
      generatedAt: ctx.now.toISOString(),
      orientation: REPORT_CATALOG.timesheetDays.orientation,
      kpis: attendanceKpis(attendance),
      sections: [{ kind: 'table', id: 'timesheetDays', columns: COLUMNS, rows }],
      notes,
      truncated,
      rowCount: dayRows,
    };
  }
}

function dayRow(
  item: PersonaAttendance,
  day: AttendanceDay,
  plan: AttendanceDayPlan,
  calendar: ReadonlyMap<string, CalendarDay>,
  timeZone: string,
): ReportRow {
  const counted = day.status === 'worked' || (day.status === 'absence' && day.flags.workedDuringAbsence);
  const marks = dayMarks(day);
  const marksTone =
    day.status === 'absent'
      ? ('danger' as const)
      : day.status === 'absence' || day.status === 'dayOff' || day.status === 'holiday' || day.status === 'noSchedule'
        ? ('muted' as const)
        : undefined;

  return {
    kind: 'data',
    cells: {
      date: {
        text: TEXT.date(day.date, isoWeekday(day.date)),
        sort: day.date,
        link: dayJournalLink(item.persona.id, day.date, timeZone),
      },
      plan: { text: planText(plan, calendar), sort: null, ...(planIsOff(plan) && { tone: 'muted' as const }) },
      firstIn: time(day.firstIn, day.date, timeZone),
      lastOut: time(day.lastOut, day.date, timeZone),
      worked: counted
        ? { text: workedText(day), sort: day.workedMinutes ?? -1, tone: workedTone(day) }
        : { text: '', sort: null },
      late: minutes(day.lateMinutes),
      earlyLeave: minutes(day.earlyLeaveMinutes),
      marks: { text: DAY.joinMarks(marks), sort: marks.length > 0 ? DAY.joinMarks(marks) : null, ...(marksTone && { tone: marksTone }) },
    },
  };
}

function totalRow(item: PersonaAttendance): ReportRow {
  const { summary } = item;
  return {
    kind: 'total',
    cells: {
      date: { text: TEXT.total },
      plan: { text: TEXT.plan.norm(formatHoursMinutes(summary.plannedMinutes)), sort: summary.plannedMinutes },
      worked: { text: formatHoursMinutes(summary.workedMinutes), sort: summary.workedMinutes },
      late: minutes(summary.lateMinutes),
      earlyLeave: minutes(summary.earlyLeaveMinutes),
      marks: {
        text: TEXT.totalMarks(summary.workedDays, summary.absentDays),
        ...(summary.absentDays > 0 && { tone: 'danger' as const }),
      },
    },
  };
}

/** «09:00–18:00», «20:00→08:00», «норма 8:00», «выходной», название праздника, «нет графика». */
function planText(plan: AttendanceDayPlan, calendar: ReadonlyMap<string, CalendarDay>): string {
  const { planned } = plan;
  switch (planned.kind) {
    case 'shift': {
      const end = planned.startMinute + planned.durationMinutes;
      const start = formatTimeOfDay(planned.startMinute);
      return end > MINUTES_PER_DAY
        ? TEXT.plan.overnight(start, formatTimeOfDay(end - MINUTES_PER_DAY))
        : TEXT.plan.shift(start, formatTimeOfDay(end));
    }
    case 'norm':
      return TEXT.plan.norm(formatHoursMinutes(planned.normMinutes));
    case 'dayOff':
      return TEXT.plan.dayOff;
    case 'holiday':
      return calendar.get(plan.date)?.name ?? DAY.holidayHint;
    case 'noSchedule':
      return TEXT.plan.noSchedule;
  }
}

function planIsOff(plan: AttendanceDayPlan): boolean {
  return plan.planned.kind !== 'shift' && plan.planned.kind !== 'norm';
}

function time(iso: string | null, date: string, timeZone: string): ReportCell {
  return iso ? { text: localTime(iso, date, timeZone), sort: iso } : { text: '', sort: null };
}

/** Опоздание и ранний уход — «0:07»; нет — пусто. */
function minutes(value: number): ReportCell {
  return value > 0 ? { text: formatHoursMinutes(value), sort: value, tone: 'warning' } : { text: '', sort: null };
}
