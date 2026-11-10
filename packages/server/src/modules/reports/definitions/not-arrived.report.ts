import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatLateness,
  formatReportCount,
  formatTimeOfDay,
  zonedInstant,
  zonedMinuteOfDay,
  type ReportColumn,
  type ReportNote,
  type ReportResult,
  type ReportRow,
} from '@reflex/shared';
import { AttendanceLoader, type PersonaAttendance } from '../attendance/attendance-loader';
import type { ReportContext, ReportDefinition } from '../report-definition';

const TEXT = REPORT_MESSAGES.notArrived;
const MINUTE_MS = 60_000;

const COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'shiftStart', title: TEXT.columns.shiftStart, kind: 'time', weight: 2 },
  { key: 'lateBy', title: TEXT.columns.lateBy, kind: 'duration', align: 'right', weight: 2 },
];

interface NotArrived {
  readonly item: PersonaAttendance;
  readonly startMinute: number;
  readonly lateBy: number;
}

/**
 * «Не пришли сегодня» (шаг 155): у сотрудника сегодня смена (не отсутствие,
 * не выходной), её начало + допуск прошли, а прохода нет. Расчёт — тот же
 * `computeAttendance` на один день (`AttendanceLoader`): один запрос проходов
 * на всех — отчёт рассылается по утрам (этап 5) и должен быть быстрым.
 *
 * Статус дня — `pending` (окно смены не кончилось) или `absent` (кончилось —
 * вечером, у ранней смены): в обоих случаях прохода нет вовсе. Смена-норма
 * без времени начала опоздать не может — в список не попадает.
 */
@Injectable()
export class NotArrivedReport implements ReportDefinition<'notArrived'> {
  readonly type = 'notArrived' as const;

  constructor(private readonly loader: AttendanceLoader) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx, period, timeZone, now } = ctx;
    const attendance = await this.loader.load(tx, {
      personaScope: { personaIds: ctx.query.personas, departmentIds: ctx.scope.departmentIds },
      period: { from: period.from, to: period.from },
      now,
      timeZone,
      source: ctx.eventsSource,
    });

    let planned = 0;
    const missing: NotArrived[] = [];
    for (const item of attendance) {
      const day = item.days[0];
      const plan = item.plans[0];
      if (!day || !plan) continue;
      // Норма есть только у рабочего дня без отсутствия.
      if (day.plannedMinutes !== null) planned++;
      if (plan.planned.kind !== 'shift' || (day.status !== 'pending' && day.status !== 'absent')) continue;

      const start = zonedInstant(day.date, plan.planned.startMinute, timeZone).getTime();
      const lateBy = Math.floor((now.getTime() - start) / MINUTE_MS);
      // Как опоздание в расчёте: больше допуска, а не «не меньше».
      if (lateBy > (plan.rules?.lateToleranceMinutes ?? 0)) {
        missing.push({ item, startMinute: plan.planned.startMinute, lateBy });
      }
    }
    missing.sort(
      (a, b) =>
        a.item.persona.departmentName.localeCompare(b.item.persona.departmentName, 'ru') ||
        a.item.persona.name.localeCompare(b.item.persona.name, 'ru'),
    );

    const shown = missing.slice(0, ctx.rowLimit);
    const truncated = shown.length < missing.length;
    const rows = shown.map(
      ({ item, startMinute, lateBy }): ReportRow => ({
        kind: 'data',
        cells: {
          persona: {
            text: item.persona.name,
            sort: item.persona.name,
            link: { kind: 'persona', personaId: item.persona.id },
          },
          department: { text: item.persona.departmentName, sort: item.persona.departmentName },
          shiftStart: { text: formatTimeOfDay(startMinute), sort: startMinute },
          lateBy: { text: formatLateness(lateBy), sort: lateBy, tone: 'warning' },
        },
      }),
    );

    const notes: ReportNote[] = truncated ? [{ tone: 'warning', text: TEXT.truncatedNote(ctx.rowLimit) }] : [];
    return {
      reportType: 'notArrived',
      title: REPORT_MESSAGES.types.notArrived.title,
      subtitle: [TEXT.asOfLine(formatTimeOfDay(zonedMinuteOfDay(now, timeZone))), ...ctx.subtitle],
      period: null,
      generatedAt: now.toISOString(),
      orientation: REPORT_CATALOG.notArrived.orientation,
      kpis: [
        {
          label: TEXT.kpis.notArrived,
          value: formatReportCount(missing.length),
          ...(missing.length > 0 && { tone: 'warning' as const }),
        },
        { label: TEXT.kpis.planned, value: formatReportCount(planned) },
      ],
      sections: [{ kind: 'table', id: 'notArrived', columns: COLUMNS, rows }],
      notes,
      truncated,
      rowCount: rows.length,
    };
  }
}
