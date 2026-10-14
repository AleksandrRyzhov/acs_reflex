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

const TEXT = REPORT_MESSAGES.evacuation;

const COLUMNS: readonly ReportColumn[] = [
  { key: 'number', title: TEXT.columns.number, kind: 'number', weight: 1 },
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 4 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'since', title: TEXT.columns.since, kind: 'datetime', weight: 2 },
  { key: 'mark', title: TEXT.columns.mark, kind: 'text', weight: 1.5 },
];

/**
 * «Эвакуационный список» (шаг 145): те же разделы по зонам, что у «Кто на
 * объекте», внутри зоны — по ФИО; «Отметка» пустая — для галочки ручкой.
 * Номер сквозной: последний — сколько людей в списке.
 */
@Injectable()
export class EvacuationReport implements ReportDefinition<'evacuation'> {
  readonly type = 'evacuation' as const;

  constructor(private readonly presence: PresenceService) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const snapshot = await this.presence.read(ctx.tx, {
      now: ctx.now,
      departmentIds: ctx.scope.departmentIds,
      territoryIds: ctx.scope.territoryIds,
    });
    const { groups, truncated, shown } = presenceGroups(snapshot, ctx.rowLimit);

    let number = 0;
    const rows = groups.flatMap(({ zone, people }): ReportRow[] => [
      { kind: 'group', title: zoneGroupTitle(zone), cells: {} },
      ...people.map((person): ReportRow => {
        number += 1;
        return {
          kind: 'data',
          cells: {
            number: { text: String(number), sort: number },
            persona: { text: person.name, sort: person.name, link: { kind: 'persona', personaId: person.personaId } },
            department: { text: person.departmentName, sort: person.departmentName },
            since: { text: formatZonedDateTime(new Date(person.since), ctx.timeZone), sort: person.since },
            mark: { text: '', sort: null },
          },
        };
      }),
    ]);

    const { date, time } = zonedDateAndTime(ctx.now, ctx.timeZone);
    return {
      reportType: 'evacuation',
      title: REPORT_MESSAGES.types.evacuation.title,
      subtitle: [TEXT.generatedLine(date, time), ...ctx.subtitle],
      period: null,
      generatedAt: ctx.now.toISOString(),
      orientation: REPORT_CATALOG.evacuation.orientation,
      kpis: [
        { label: REPORT_MESSAGES.presence.kpis.inside, value: formatReportCount(snapshot.people.length) },
        {
          label: REPORT_MESSAGES.presence.kpis.zones,
          value: formatReportCount(snapshot.zones.filter((zone) => zone.count > 0).length),
        },
      ],
      sections: [{ kind: 'table', id: 'evacuation', columns: COLUMNS, rows }],
      notes: presenceNotes(snapshot, truncated, ctx.rowLimit),
      truncated,
      rowCount: shown,
    };
  }
}
