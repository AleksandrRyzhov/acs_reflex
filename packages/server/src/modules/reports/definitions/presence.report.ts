import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatReportCount,
  formatZonedDateTime,
  type ReportColumn,
  type ReportResult,
  type ReportRow,
} from '@reflex/shared';
import { presenceGroups, presenceNotes, zoneGroupTitle, zonedDateAndTime } from '../presence/presence-groups';
import { PresenceService } from '../presence/presence.service';
import type { ReportContext, ReportDefinition } from '../report-definition';

const TEXT = REPORT_MESSAGES.presence;

const COLUMNS: readonly ReportColumn[] = [
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 3 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'since', title: TEXT.columns.since, kind: 'datetime', weight: 2 },
  { key: 'device', title: TEXT.columns.device, kind: 'text', weight: 2 },
];

/**
 * «Кто на объекте» (шаг 145): снимок `presenceSql` на момент формирования,
 * разделы по зонам. Без периода — `period: null`.
 */
@Injectable()
export class PresenceReport implements ReportDefinition<'presence'> {
  readonly type = 'presence' as const;

  constructor(private readonly presence: PresenceService) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const snapshot = await this.presence.read(ctx.tx, {
      now: ctx.now,
      departmentIds: ctx.scope.departmentIds,
      territoryIds: ctx.scope.territoryIds,
    });
    const { groups, truncated, shown } = presenceGroups(snapshot, ctx.rowLimit);

    const rows = groups.flatMap(({ zone, people }): ReportRow[] => [
      { kind: 'group', title: zoneGroupTitle(zone), cells: {} },
      ...people.map(
        (person): ReportRow => ({
          kind: 'data',
          cells: {
            persona: { text: person.name, sort: person.name, link: { kind: 'persona', personaId: person.personaId } },
            department: { text: person.departmentName, sort: person.departmentName },
            since: {
              text: formatZonedDateTime(new Date(person.since), ctx.timeZone),
              sort: person.since,
              ...(person.overDay && { tone: 'warning' as const, hint: TEXT.overDayHint }),
            },
            device: person.deviceName
              ? { text: person.deviceName, sort: person.deviceName }
              : { text: REPORT_MESSAGES.empty, sort: null },
          },
        }),
      ),
    ]);

    const { date, time } = zonedDateAndTime(ctx.now, ctx.timeZone);
    const overDay = snapshot.people.filter((person) => person.overDay).length;
    return {
      reportType: 'presence',
      title: REPORT_MESSAGES.types.presence.title,
      subtitle: [TEXT.asOfLine(date, time), ...ctx.subtitle],
      period: null,
      generatedAt: ctx.now.toISOString(),
      orientation: REPORT_CATALOG.presence.orientation,
      kpis: [
        { label: TEXT.kpis.inside, value: formatReportCount(snapshot.people.length) },
        { label: TEXT.kpis.zones, value: formatReportCount(snapshot.zones.filter((zone) => zone.count > 0).length) },
        { label: TEXT.kpis.overDay, value: formatReportCount(overDay), ...(overDay > 0 && { tone: 'warning' as const }) },
      ],
      sections: [{ kind: 'table', id: 'presence', columns: COLUMNS, rows }],
      notes: presenceNotes(snapshot, truncated, ctx.rowLimit),
      truncated,
      rowCount: shown,
    };
  }
}
