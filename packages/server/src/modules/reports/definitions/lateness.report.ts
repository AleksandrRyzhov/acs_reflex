import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatHoursMinutes,
  formatLateness,
  formatReportCount,
  formatTimeOfDay,
  isoWeekday,
  type AttendanceDay,
  type ReportCell,
  type ReportColumn,
  type ReportKpi,
  type ReportNote,
  type ReportResult,
  type ReportRow,
} from '@reflex/shared';
import { countWithoutSchedule, dayJournalLink, localTime } from '../attendance/attendance-cells';
import { AttendanceLoader, type PersonaAttendance } from '../attendance/attendance-loader';
import type { ReportContext, ReportDefinition } from '../report-definition';

const TEXT = REPORT_MESSAGES.lateness;
const DAY = REPORT_MESSAGES.attendance;
const MINUTES_PER_DAY = 1440;
/** Столько строк «По сотрудникам» с наибольшей суммой опозданий — красные. */
const TOP_LATE_ROWS = 3;

const PERSONA_COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'lateCount', title: TEXT.columns.lateCount, kind: 'number', align: 'right', weight: 2 },
  { key: 'lateTotal', title: TEXT.columns.lateTotal, kind: 'duration', align: 'right', weight: 2 },
  { key: 'earlyCount', title: TEXT.columns.earlyCount, kind: 'number', align: 'right', weight: 2 },
  { key: 'earlyTotal', title: TEXT.columns.earlyTotal, kind: 'duration', align: 'right', weight: 2 },
  { key: 'absent', title: TEXT.columns.absent, kind: 'number', align: 'right', weight: 2 },
];

const CASE_COLUMNS: readonly ReportColumn[] = [
  { key: 'date', title: TEXT.columns.date, kind: 'date', weight: 3 },
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'what', title: TEXT.columns.what, kind: 'text', weight: 3 },
  { key: 'planned', title: TEXT.columns.planned, kind: 'time', weight: 2 },
  { key: 'actual', title: TEXT.columns.actual, kind: 'time', weight: 2 },
  { key: 'by', title: TEXT.columns.by, kind: 'duration', align: 'right', weight: 2 },
];

/** Опоздание или ранний уход дня — не короче порога. */
interface LatenessCase {
  readonly item: PersonaAttendance;
  readonly day: AttendanceDay;
  readonly kind: 'late' | 'early';
  /** Время по графику: начало смены (опоздание) или конец (ранний уход). */
  readonly plannedMinute: number;
  /** ISO первого входа или последнего выхода. */
  readonly at: string;
  readonly minutes: number;
}

interface PersonaTotals {
  readonly item: PersonaAttendance;
  lateCount: number;
  lateMinutes: number;
  earlyCount: number;
  earlyMinutes: number;
}

/**
 * «Опоздания и ранние уходы» (шаг 155) — на расчёте табеля
 * (`AttendanceLoader`, `computeAttendance`): допуск графика уже учтён в
 * расчёте, порог отчёта (`threshold`) отсекает короткие случаи в обоих
 * разделах и в показателях. Лимит строк — на раздел «Все случаи».
 */
@Injectable()
export class LatenessReport implements ReportDefinition<'lateness'> {
  readonly type = 'lateness' as const;

  constructor(private readonly loader: AttendanceLoader) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx, period, timeZone } = ctx;
    const threshold = ctx.query.threshold;
    const attendance = await this.loader.load(tx, {
      personaScope: { personaIds: ctx.query.personas, departmentIds: ctx.scope.departmentIds },
      period,
      now: ctx.now,
      timeZone,
      source: ctx.eventsSource,
    });

    const cases = attendance.flatMap((item) => casesOf(item, threshold));
    cases.sort(
      (a, b) =>
        a.day.date.localeCompare(b.day.date) ||
        a.at.localeCompare(b.at) ||
        a.item.persona.name.localeCompare(b.item.persona.name, 'ru'),
    );

    const totals = personaTotals(cases);
    const topLate = new Set(
      totals
        .filter((total) => total.lateMinutes > 0)
        .slice(0, TOP_LATE_ROWS)
        .map((total) => total.item.persona.id),
    );
    const personaRows = totals.map((total) => personaRow(total, topLate.has(total.item.persona.id)));

    const shown = cases.slice(0, ctx.rowLimit);
    const caseRows = shown.map((item) => caseRow(item, timeZone));
    const truncated = shown.length < cases.length;

    const notes: ReportNote[] = [{ tone: 'info', text: TEXT.toleranceNote }];
    const withoutSchedule = countWithoutSchedule(attendance);
    if (withoutSchedule > 0) notes.push({ tone: 'warning', text: DAY.noScheduleNote(withoutSchedule) });
    if (attendance.some((item) => item.summary.noExitDays > 0)) notes.push({ tone: 'info', text: TEXT.noExitNote });
    if (truncated) notes.push({ tone: 'warning', text: TEXT.truncatedNote(ctx.rowLimit) });

    return {
      reportType: 'lateness',
      title: REPORT_MESSAGES.types.lateness.title,
      subtitle: threshold > 0 ? [...ctx.subtitle, TEXT.thresholdLine(threshold)] : ctx.subtitle,
      period: { from: period.from, to: period.to },
      generatedAt: ctx.now.toISOString(),
      orientation: REPORT_CATALOG.lateness.orientation,
      kpis: kpis(cases),
      sections: [
        { kind: 'table', id: 'personas', title: TEXT.sections.personas, columns: PERSONA_COLUMNS, rows: personaRows },
        { kind: 'table', id: 'cases', title: TEXT.sections.cases, columns: CASE_COLUMNS, rows: caseRows },
      ],
      notes,
      truncated,
      rowCount: caseRows.length,
    };
  }
}

/** Случаи дня: опоздание и ранний уход бывают только у смены (у нормы и без плана — 0). */
function casesOf(item: PersonaAttendance, threshold: number): LatenessCase[] {
  const cases: LatenessCase[] = [];
  item.days.forEach((day, index) => {
    const { planned } = item.plans[index]!;
    if (planned.kind !== 'shift') return;
    if (day.lateMinutes > 0 && day.lateMinutes >= threshold && day.firstIn) {
      cases.push({ item, day, kind: 'late', plannedMinute: planned.startMinute, at: day.firstIn, minutes: day.lateMinutes });
    }
    if (day.earlyLeaveMinutes > 0 && day.earlyLeaveMinutes >= threshold && day.lastOut) {
      cases.push({
        item,
        day,
        kind: 'early',
        plannedMinute: (planned.startMinute + planned.durationMinutes) % MINUTES_PER_DAY,
        at: day.lastOut,
        minutes: day.earlyLeaveMinutes,
      });
    }
  });
  return cases;
}

/** Только сотрудники со случаями; по сумме опозданий (убывание), затем ранних уходов, затем по ФИО. */
function personaTotals(cases: readonly LatenessCase[]): PersonaTotals[] {
  const byPersona = new Map<string, PersonaTotals>();
  for (const item of cases) {
    let total = byPersona.get(item.item.persona.id);
    if (!total) {
      total = { item: item.item, lateCount: 0, lateMinutes: 0, earlyCount: 0, earlyMinutes: 0 };
      byPersona.set(item.item.persona.id, total);
    }
    if (item.kind === 'late') {
      total.lateCount++;
      total.lateMinutes += item.minutes;
    } else {
      total.earlyCount++;
      total.earlyMinutes += item.minutes;
    }
  }
  return [...byPersona.values()].sort(
    (a, b) =>
      b.lateMinutes - a.lateMinutes ||
      b.earlyMinutes - a.earlyMinutes ||
      a.item.persona.name.localeCompare(b.item.persona.name, 'ru'),
  );
}

function personaRow(total: PersonaTotals, top: boolean): ReportRow {
  const { persona, summary } = total.item;
  const tone = top ? ({ tone: 'danger' } as const) : {};
  const count = (value: number): ReportCell => ({ text: value > 0 ? formatReportCount(value) : '', sort: value, ...tone });
  const duration = (value: number): ReportCell => ({ text: value > 0 ? formatHoursMinutes(value) : '', sort: value, ...tone });
  return {
    kind: 'data',
    cells: {
      persona: { text: persona.name, sort: persona.name, link: { kind: 'persona', personaId: persona.id }, ...tone },
      department: { text: persona.departmentName, sort: persona.departmentName, ...tone },
      lateCount: count(total.lateCount),
      lateTotal: duration(total.lateMinutes),
      earlyCount: count(total.earlyCount),
      earlyTotal: duration(total.earlyMinutes),
      absent: count(summary.absentDays),
    },
  };
}

function caseRow(item: LatenessCase, timeZone: string): ReportRow {
  const { day } = item;
  const { persona } = item.item;
  return {
    kind: 'data',
    cells: {
      date: {
        text: REPORT_MESSAGES.timesheetDays.date(day.date, isoWeekday(day.date)),
        sort: day.date,
        link: dayJournalLink(persona.id, day.date, timeZone),
      },
      persona: { text: persona.name, sort: persona.name },
      what: { text: TEXT.kinds[item.kind], sort: item.kind },
      planned: { text: formatTimeOfDay(item.plannedMinute), sort: item.plannedMinute },
      actual: { text: localTime(item.at, day.date, timeZone), sort: item.at },
      by: { text: formatLateness(item.minutes), sort: item.minutes, tone: 'warning' },
    },
  };
}

/** Опозданий, сотрудников опаздывали, среднее опоздание, ранних уходов — по случаям не короче порога. */
function kpis(cases: readonly LatenessCase[]): ReportKpi[] {
  const late = cases.filter((item) => item.kind === 'late');
  const early = cases.length - late.length;
  const latePersonas = new Set(late.map((item) => item.item.persona.id)).size;
  const average = late.length > 0 ? Math.round(late.reduce((sum, item) => sum + item.minutes, 0) / late.length) : null;
  return [
    { label: TEXT.kpis.late, value: formatReportCount(late.length), ...(late.length > 0 && { tone: 'warning' as const }) },
    { label: TEXT.kpis.latePersonas, value: formatReportCount(latePersonas) },
    { label: TEXT.kpis.averageLate, value: average === null ? REPORT_MESSAGES.empty : formatLateness(average) },
    { label: TEXT.kpis.early, value: formatReportCount(early), ...(early > 0 && { tone: 'warning' as const }) },
  ];
}
