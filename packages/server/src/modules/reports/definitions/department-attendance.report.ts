import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  datesBetween,
  formatPercent,
  formatReportCount,
  isoWeekday,
  zonedInstant,
  type AbsenceKind,
  type AttendanceDay,
  type AttendanceDayPlan,
  type ReportCell,
  type ReportChartBar,
  type ReportColumn,
  type ReportNote,
  type ReportResult,
  type ReportRow,
  type ReportTone,
} from '@reflex/shared';
import { HolidaysRepository } from '../../work-time/holidays.repository';
import { byDepartment, countWithoutSchedule, isCalendarDayOff } from '../attendance/attendance-cells';
import { AttendanceLoader, type PersonaAttendance } from '../attendance/attendance-loader';
import type { ReportContext, ReportDefinition } from '../report-definition';
import { loadCalendar } from './timesheet.report';

const TEXT = REPORT_MESSAGES.departmentAttendance;
const MINUTE_MS = 60_000;

/** Норма явки — линия на графике; ниже — `warning`, ниже `DANGER_BELOW` — `danger`. */
const TARGET_PERCENT = 90;
const DANGER_BELOW = 70;

/** Ключ колонки дня — дата. */
const dayKey = (date: string) => `d${date}`;

/** Счёт одного дня (или периода) по набору сотрудников. */
interface Tally {
  /** Рабочий по графику день без отсутствия; сегодня — только у кого смена уже началась. */
  planned: number;
  /** Из запланированных пришли. */
  came: number;
  /** Прогулов. */
  absent: number;
  /** Отсутствия в рабочие дни — по видам. */
  absences: Partial<Record<AbsenceKind, number>>;
}

const emptyTally = (): Tally => ({ planned: 0, came: 0, absent: 0, absences: {} });

/**
 * «Посещаемость подразделений» (шаг 156): по каждому дню и подразделению —
 * запланировано, пришли, в отсутствии, прогулы; явка = пришли / запланировано.
 * Расчёт — `AttendanceLoader` (`computeAttendance`), без времён прихода: только
 * числа, поэтому право `reports.view`. Раздел-график — явка по дням по всему
 * отбору, таблица — подразделения (текущие) и итог.
 */
@Injectable()
export class DepartmentAttendanceReport implements ReportDefinition<'departmentAttendance'> {
  readonly type = 'departmentAttendance' as const;

  constructor(
    private readonly loader: AttendanceLoader,
    private readonly holidays: HolidaysRepository,
  ) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx, period, timeZone, now } = ctx;
    const attendance = await this.loader.load(tx, {
      personaScope: { departmentIds: ctx.scope.departmentIds },
      period,
      now,
      timeZone,
      source: ctx.eventsSource,
    });
    const calendar = await loadCalendar(this.holidays, tx, period.from, period.to);
    const dates = datesBetween(period.from, period.to);

    const departments = byDepartment(attendance).map((group) => ({ group, days: dates.map((_, index) => tallyDay(group, index, now, timeZone)) }));
    const totalDays = dates.map((_, index) => tallyDay(attendance, index, now, timeZone));

    const bars = dates.map((date, index): ReportChartBar => {
      const tally = totalDays[index]!;
      const percent = attendancePercent(tally);
      const detail = percent === null ? TEXT.noPlannedHint : dayHint(tally);
      return {
        label: TEXT.barLabel(date),
        value: percent ?? 0,
        ...(percent === null ? { tone: 'muted' as const } : toneOf(percent) !== 'default' && { tone: toneOf(percent) }),
        hint: TEXT.barHint(date, isoWeekday(date), percent === null ? detail : `${formatPercent(percent)}, ${detail}`),
      };
    });

    const columns: ReportColumn[] = [
      { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 6 },
      { key: 'personas', title: TEXT.columns.personas, kind: 'number', weight: 3 },
      ...dates.map(
        (date): ReportColumn => ({
          key: dayKey(date),
          title: REPORT_MESSAGES.timesheet.dayTitle(date),
          kind: 'status',
          align: 'center',
          weight: 1,
          ...(isCalendarDayOff(date, calendar.get(date)) && { headerTone: 'muted' as const }),
        }),
      ),
      { key: 'average', title: TEXT.columns.average, kind: 'status', align: 'right', weight: 3 },
    ];

    const row = (kind: 'data' | 'total', name: string, personas: number, days: readonly Tally[]): ReportRow => ({
      kind,
      cells: {
        department: { text: name, sort: name },
        personas: { text: formatReportCount(personas), sort: personas },
        ...Object.fromEntries(dates.map((date, index) => [dayKey(date), percentCell(days[index]!)])),
        average: percentCell(sumTallies(days)),
      },
    });
    const rows: ReportRow[] = [
      ...departments.map(({ group, days }) => row('data', group[0]!.persona.departmentName, group.length, days)),
      ...(departments.length > 0 ? [row('total', TEXT.total, attendance.length, totalDays)] : []),
    ];

    const total = sumTallies(totalDays);
    const average = attendancePercent(total);
    const worst = totalDays.reduce<{ percent: number; date: string } | null>((found, tally, index) => {
      const percent = attendancePercent(tally);
      return percent !== null && (found === null || percent < found.percent) ? { percent, date: dates[index]! } : found;
    }, null);
    const absenceDays = Object.values(total.absences).reduce((sum, count) => sum + (count ?? 0), 0);

    const notes: ReportNote[] = [{ tone: 'info', text: TEXT.explainNote }];
    const withoutSchedule = countWithoutSchedule(attendance);
    if (withoutSchedule > 0) notes.push({ tone: 'warning', text: REPORT_MESSAGES.attendance.noScheduleNote(withoutSchedule) });

    return {
      reportType: 'departmentAttendance',
      title: REPORT_MESSAGES.types.departmentAttendance.title,
      subtitle: ctx.subtitle,
      period: { from: period.from, to: period.to },
      generatedAt: now.toISOString(),
      orientation: REPORT_CATALOG.departmentAttendance.orientation,
      kpis: [
        {
          label: TEXT.kpis.average,
          value: average === null ? REPORT_MESSAGES.empty : formatPercent(average),
          ...(average !== null && toneOf(average) !== 'default' && { tone: toneOf(average) }),
        },
        {
          label: TEXT.kpis.worst,
          value: worst === null ? REPORT_MESSAGES.empty : TEXT.worstValue(worst.percent, worst.date),
          ...(worst !== null && toneOf(worst.percent) !== 'default' && { tone: toneOf(worst.percent) }),
        },
        { label: TEXT.kpis.absent, value: formatReportCount(total.absent), ...(total.absent > 0 && { tone: 'danger' as const }) },
        { label: TEXT.kpis.absence, value: formatReportCount(absenceDays) },
      ],
      sections:
        attendance.length === 0
          ? []
          : [
              { kind: 'chart', id: 'chart', title: TEXT.chartTitle, unit: '%', bars, target: TARGET_PERCENT },
              { kind: 'table', id: 'departments', columns, rows },
            ],
      notes,
      truncated: false,
      rowCount: rows.length,
    };
  }
}

/**
 * Счёт дня `index` по сотрудникам. Запланирован — рабочий день по графику без
 * отсутствия (`plannedMinutes` есть); сегодняшний `pending` — только если
 * смена с допуском уже началась (как «Не пришли сегодня»): иначе утром явка
 * сегодня была бы низкой из-за тех, чья смена ещё впереди.
 */
function tallyDay(items: readonly PersonaAttendance[], index: number, now: Date, timeZone: string): Tally {
  const tally = emptyTally();
  for (const item of items) {
    const day = item.days[index]!;
    const plan = item.plans[index]!;
    const workday = plan.planned.kind === 'shift' || plan.planned.kind === 'norm';
    if (day.status === 'absence' && day.absenceKind && workday) {
      tally.absences[day.absenceKind] = (tally.absences[day.absenceKind] ?? 0) + 1;
      continue;
    }
    if (day.plannedMinutes === null) continue;
    if (day.status === 'pending' && !shiftDue(day, plan, now, timeZone)) continue;
    tally.planned++;
    if (day.status === 'worked') tally.came++;
    if (day.status === 'absent') tally.absent++;
  }
  return tally;
}

/** Смена началась и допуск опоздания прошёл; у нормы без времени — никогда. */
function shiftDue(day: AttendanceDay, plan: AttendanceDayPlan, now: Date, timeZone: string): boolean {
  if (plan.planned.kind !== 'shift') return false;
  const start = zonedInstant(day.date, plan.planned.startMinute, timeZone).getTime();
  return Math.floor((now.getTime() - start) / MINUTE_MS) > (plan.rules?.lateToleranceMinutes ?? 0);
}

function sumTallies(tallies: readonly Tally[]): Tally {
  const sum = emptyTally();
  for (const tally of tallies) {
    sum.planned += tally.planned;
    sum.came += tally.came;
    sum.absent += tally.absent;
    for (const [kind, count] of Object.entries(tally.absences) as [AbsenceKind, number][]) {
      sum.absences[kind] = (sum.absences[kind] ?? 0) + count;
    }
  }
  return sum;
}

/** Явка в целых процентах; нет запланированных — `null` («—»). */
function attendancePercent(tally: Tally): number | null {
  return tally.planned === 0 ? null : Math.round((tally.came * 100) / tally.planned);
}

/** Ниже 70 % — `danger`, ниже 90 % — `warning`. */
function toneOf(percent: number): ReportTone {
  return percent < DANGER_BELOW ? 'danger' : percent < TARGET_PERCENT ? 'warning' : 'default';
}

function dayHint(tally: Tally): string {
  return TEXT.dayHint(tally.came, tally.planned, tally.absences, tally.absent);
}

/** «92 %» с тоном по порогам и подсказкой «пришли 23 из 25, в отпуске 2»; без запланированных — «—». */
function percentCell(tally: Tally): ReportCell {
  const percent = attendancePercent(tally);
  if (percent === null) return { text: REPORT_MESSAGES.empty, sort: null, tone: 'muted', hint: TEXT.noPlannedHint };
  const tone = toneOf(percent);
  return { text: formatPercent(percent), sort: percent, ...(tone !== 'default' && { tone }), hint: dayHint(tally) };
}
