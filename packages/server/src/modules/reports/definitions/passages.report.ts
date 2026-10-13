import { Injectable } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatReportCount,
  formatZonedDateTime,
  personaFullName,
  type ReportCell,
  type ReportColumn,
  type ReportNote,
  type ReportResult,
  type ReportRow,
  type TerritoryRef,
} from '@reflex/shared';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { DevicesRepository } from '../../devices/devices.repository';
import { PersonasRepository } from '../../personas/personas.repository';
import { TerritoriesRepository } from '../../territories/territories.repository';
import { movementTerritoryIds, toTerritoryMovement } from '../../territories/territory-movement';
import type { ReportContext, ReportDefinition } from '../report-definition';
import { effectivePassagesSql } from '../sql/effective-passages.sql';

/** Строка `effectivePassagesSql` — нужные отчёту колонки. */
interface PassageRow {
  occurred_at: Date;
  id: bigint;
  device_id: string;
  persona_id: string;
  department_id: string | null;
  from_territory_id: number | null;
  to_territory_id: number | null;
  outcome: string | null;
  persona_name_snapshot: string | null;
  department_name_snapshot: string | null;
  device_name_snapshot: string | null;
}

interface PassageTotals {
  passages: number;
  personas: number;
  devices: number;
  withoutDirection: number;
}

/** Ссылка из времени прохода — журнал вокруг этого момента. */
const JOURNAL_LINK_MARGIN_MS = 60_000;

const TEXT = REPORT_MESSAGES.passages;

const COLUMNS: readonly ReportColumn[] = [
  { key: 'occurredAt', title: TEXT.columns.occurredAt, kind: 'datetime', weight: 2 },
  { key: 'persona', title: TEXT.columns.persona, kind: 'text', weight: 3 },
  { key: 'department', title: TEXT.columns.department, kind: 'text', weight: 3 },
  { key: 'device', title: TEXT.columns.device, kind: 'text', weight: 2 },
  { key: 'movement', title: TEXT.columns.movement, kind: 'text', weight: 3 },
  { key: 'outcome', title: TEXT.columns.outcome, kind: 'status', weight: 2 },
];

/**
 * «Проходы за период» (шаг 141): каждый состоявшийся проход (`effectivePassagesSql`)
 * по времени. Имена — как в журнале: сотрудники включая удалённых, подразделение
 * и дверь — текущее имя или снимок в строке, зоны включая скрытые.
 */
@Injectable()
export class PassagesReport implements ReportDefinition<'passages'> {
  readonly type = 'passages' as const;

  constructor(
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly devices: DevicesRepository,
    private readonly territories: TerritoriesRepository,
  ) {}

  async run(ctx: ReportContext): Promise<ReportResult> {
    const { tx } = ctx;
    // Лишняя строка сверх лимита — признак «обрезано».
    const fetched = await tx.$queryRaw<PassageRow[]>`
      SELECT * FROM (${effectivePassagesSql(ctx.scope)}) p
      ORDER BY p.occurred_at, p.id
      LIMIT ${ctx.rowLimit + 1}`;
    const truncated = fetched.length > ctx.rowLimit;
    const rows = truncated ? fetched.slice(0, ctx.rowLimit) : fetched;

    // По запросу на вид; последовательно — у транзакции одно соединение.
    const pick = (column: (row: PassageRow) => string | null) => rows.flatMap((row) => column(row) ?? []);
    const personas = await this.personas.findNamesByIdsIncludingDeleted(tx, pick((row) => row.persona_id));
    const departments = await this.departments.findNamesByIds(tx, pick((row) => row.department_id));
    const devices = await this.devices.findNamesByIds(tx, pick((row) => row.device_id));
    const territories = await this.territories.findNamesByIdsIncludingDeleted(
      tx,
      movementTerritoryIds(rows.map((row) => ({ fromTerritoryId: row.from_territory_id, toTerritoryId: row.to_territory_id }))),
    );

    const zoneName = (ref: TerritoryRef | null) =>
      ref === null ? null : ref.deleted ? REPORT_MESSAGES.hiddenTerritory(ref.name) : ref.name;

    const reportRows = rows.map((row): ReportRow => {
      const persona = personas.get(row.persona_id);
      const fio = persona ? personaFullName(persona) : (row.persona_name_snapshot ?? REPORT_MESSAGES.empty);
      const movement = toTerritoryMovement(
        { fromTerritoryId: row.from_territory_id, toTerritoryId: row.to_territory_id },
        territories,
      );
      const at = row.occurred_at.getTime();

      const cells: Record<string, ReportCell> = {
        occurredAt: {
          text: formatZonedDateTime(row.occurred_at, ctx.timeZone),
          sort: row.occurred_at.toISOString(),
          link: {
            kind: 'journal',
            personaId: row.persona_id,
            from: new Date(at - JOURNAL_LINK_MARGIN_MS).toISOString(),
            to: new Date(at + JOURNAL_LINK_MARGIN_MS).toISOString(),
          },
        },
        persona: {
          text: persona?.deleted ? REPORT_MESSAGES.deletedPersona(fio) : fio,
          sort: fio,
          ...(persona?.deleted && { tone: 'muted' as const }),
          link: { kind: 'persona', personaId: row.persona_id },
        },
        department: text(
          (row.department_id === null ? undefined : departments.get(row.department_id)) ?? row.department_name_snapshot,
        ),
        device: text(devices.get(row.device_id) ?? row.device_name_snapshot),
        movement: movement
          ? text(REPORT_MESSAGES.movement(zoneName(movement.from), zoneName(movement.to)))
          : { text: REPORT_MESSAGES.empty, sort: null, tone: 'muted' },
        outcome:
          row.outcome === 'confirmed'
            ? { text: TEXT.outcomeConfirmed, sort: row.outcome, tone: 'success' }
            : { text: REPORT_MESSAGES.empty, sort: null },
      };
      return { kind: 'data', cells };
    });

    // Обрезанный отчёт считает показатели по всему периоду отдельным запросом.
    const totals = truncated ? await this.totals(ctx) : summarize(rows);

    const notes: ReportNote[] = [];
    if (totals.withoutDirection > 0) notes.push({ tone: 'info', text: TEXT.noDirectionNote });
    if (truncated) notes.push({ tone: 'warning', text: TEXT.truncatedNote(ctx.rowLimit) });

    const meta = REPORT_CATALOG.passages;
    return {
      reportType: 'passages',
      title: REPORT_MESSAGES.types.passages.title,
      subtitle: ctx.subtitle,
      period: { from: ctx.period.from, to: ctx.period.to },
      generatedAt: ctx.now.toISOString(),
      orientation: meta.orientation,
      kpis: [
        { label: TEXT.kpis.passages, value: formatReportCount(totals.passages) },
        { label: TEXT.kpis.personas, value: formatReportCount(totals.personas) },
        { label: TEXT.kpis.devices, value: formatReportCount(totals.devices) },
      ],
      sections: [{ kind: 'table', id: 'passages', columns: COLUMNS, rows: reportRows }],
      notes,
      truncated,
      rowCount: reportRows.length,
    };
  }

  private async totals(ctx: ReportContext): Promise<PassageTotals> {
    const [totals] = await ctx.tx.$queryRaw<PassageTotals[]>`
      SELECT count(*)::int AS passages,
        count(DISTINCT p.persona_id)::int AS personas,
        count(DISTINCT p.device_id)::int AS devices,
        (count(*) FILTER (WHERE p.from_territory_id IS NULL AND p.to_territory_id IS NULL))::int AS "withoutDirection"
      FROM (${effectivePassagesSql(ctx.scope)}) p`;
    return totals!;
  }
}

function summarize(rows: readonly PassageRow[]): PassageTotals {
  return {
    passages: rows.length,
    personas: new Set(rows.map((row) => row.persona_id)).size,
    devices: new Set(rows.map((row) => row.device_id)).size,
    withoutDirection: rows.filter((row) => row.from_territory_id === null && row.to_territory_id === null).length,
  };
}

function text(value: string | null | undefined): ReportCell {
  return value ? { text: value, sort: value } : { text: REPORT_MESSAGES.empty, sort: null };
}
