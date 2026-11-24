import { Injectable } from '@nestjs/common';
import {
  DOOR_ALARM_KINDS,
  EVENT_KINDS,
  JOURNAL_PAGE_SIZE,
  type EventKind,
  type EventKindDefinition,
  type JournalCursor,
} from '@reflex/shared';
import type { Event, Prisma } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';
import type { JournalTable } from '../events/events-partitions.catalog';

/**
 * Which audit entries the query returns: types already intersected with the
 * operator's rights and the filters by the service; `actor` — the source
 * (ADR-0023, п. 11).
 */
export interface AuditSelection {
  readonly types: readonly string[];
  readonly actor: 'any' | 'operator' | 'system';
}

/** Parsed filters of the feed, already resolved against rights; departments expanded to their subtrees. */
export interface JournalFilter {
  readonly from: Date;
  readonly to: Date | undefined;
  /** `null` — no audit entries. */
  readonly audit: AuditSelection | null;
  /** Terminal events whose kind's definition matches; `null` — none. */
  readonly access: ((definition: EventKindDefinition) => boolean) | null;
  readonly personaIds: readonly string[] | undefined;
  readonly deviceIds: readonly string[] | undefined;
  readonly departmentIds: readonly string[] | undefined;
  /** Terminal events whose direction is from or to one of these zones (ADR-0025, п. 8). */
  readonly territoryIds: readonly number[] | undefined;
  readonly actorIds: readonly string[] | undefined;
  readonly search: string | undefined;
  readonly cursor: JournalCursor | undefined;
  /** Only rows strictly newer than this key — the live tail of the feed. */
  readonly after: JournalCursor | undefined;
}

/** The primary key, newest first (ADR-0023, п. 4): a total order. */
const NEWEST_FIRST: Prisma.EventOrderByWithRelationInput[] = [{ occurredAt: 'desc' }, { id: 'desc' }];

/**
 * Reading the single journal `events` (ADR-0023). No method here writes:
 * audit entries are written by `AuditWriter`, terminal events by ingestion
 * (`DeviceEventsRepository`), both INSERT only (AGENTS.md, ban №4).
 */
@Injectable()
export class JournalRepository {
  /**
   * A page of the feed from one table, newest first. `take` — one row more
   * than a page by default: the service learns from it whether there is a
   * next one; continuing a page in the archive it asks for what is left.
   *
   * `events_archive` (ADR-0047, п. 7) has the structure of `events`: the same
   * condition and order read either, and its rows are `Event`s.
   */
  async findPage(
    db: PrismaLike,
    filter: JournalFilter,
    table: JournalTable = 'events',
    take: number = JOURNAL_PAGE_SIZE + 1,
  ): Promise<Event[]> {
    const where = journalWhere(filter);
    if (where === null) return [];
    if (table === 'events') return db.event.findMany({ where, orderBy: NEWEST_FIRST, take });
    // Структура = Event, ADR-0047, п. 7: условие и порядок по тем же полям; строки архива — те же колонки.
    return db.eventArchive.findMany({
      where: where as Prisma.EventArchiveWhereInput,
      orderBy: NEWEST_FIRST,
      take,
    });
  }

  /**
   * Door alarms the server received since `receivedSince` (step 105), newest
   * first. `occurredSince` bounds the scan by the partition key and the
   * primary key — `received_at` has no index, and the table is the biggest
   * in the system.
   */
  async findRecentDoorAlarms(
    db: PrismaLike,
    window: { readonly occurredSince: Date; readonly receivedSince: Date; readonly limit: number },
  ): Promise<Event[]> {
    return db.event.findMany({
      where: {
        occurredAt: { gte: window.occurredSince },
        type: null,
        receivedAt: { gte: window.receivedSince },
        kind: { in: [...DOOR_ALARM_KINDS] },
      },
      orderBy: NEWEST_FIRST,
      take: window.limit,
    });
  }
}

/**
 * The condition of the feed for either table; `null` — the filter selects
 * nothing (no visible type, an empty subtree): a legal empty answer, not "no
 * filter".
 */
function journalWhere(filter: JournalFilter): Prisma.EventWhereInput | null {
  const kinds: Prisma.EventWhereInput[] = [];
  if (filter.audit && filter.audit.types.length > 0) kinds.push(auditCondition(filter.audit));
  if (filter.access) {
    const matching = kindCondition(filter.access);
    if (matching !== null) kinds.push(matching === 'all' ? { type: null } : { type: null, ...matching });
  }
  if (kinds.length === 0) return null;
  for (const list of [filter.personaIds, filter.deviceIds, filter.departmentIds, filter.territoryIds, filter.actorIds]) {
    if (list?.length === 0) return null;
  }

  const and: Prisma.EventWhereInput[] = [
    { occurredAt: filter.to ? { gte: filter.from, lte: filter.to } : { gte: filter.from } },
    kinds.length === 1 ? kinds[0]! : { OR: kinds },
  ];
  if (filter.personaIds) and.push({ personaId: { in: [...filter.personaIds] } });
  if (filter.deviceIds) and.push({ deviceId: { in: [...filter.deviceIds] } });
  if (filter.departmentIds) and.push({ departmentId: { in: [...filter.departmentIds] } });
  if (filter.territoryIds) {
    const ids = [...filter.territoryIds];
    // No index (ADR-0025, п. 9): the period bounds the scan backwards along the PK.
    and.push({ OR: [{ fromTerritoryId: { in: ids } }, { toTerritoryId: { in: ids } }] });
  }
  if (filter.actorIds) and.push({ actorUserId: { in: [...filter.actorIds] } });
  if (filter.search) and.push(searchCondition(filter.search));
  if (filter.cursor) and.push(...keysetCondition(filter.cursor, 'lt'));
  if (filter.after) and.push(...keysetCondition(filter.after, 'gt'));
  return { AND: and };
}

function auditCondition(audit: AuditSelection): Prisma.EventWhereInput {
  const types: Prisma.EventWhereInput = { type: { in: [...audit.types] } };
  if (audit.actor === 'operator') return { ...types, actorUserId: { not: null } };
  if (audit.actor === 'system') return { ...types, actorUserId: null };
  return types;
}

/**
 * The audit summary, the card number, the number and name from the terminal;
 * case-insensitive. A terminal event does not keep the persona's name — that
 * is what the persona filter is for.
 */
function searchCondition(search: string): Prisma.EventWhereInput {
  return {
    OR: [
      { summary: { contains: search, mode: 'insensitive' } },
      { cardNo: { contains: search } },
      { employeeNo: search },
      { deviceUserName: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/**
 * Rows on one side of the key in `(occurredAt, id)` order: `lt` — strictly
 * older (the next page), `gt` — strictly newer (the live tail).
 *
 * The plain bound on the time (`lte`/`gte`) next to the OR is for the
 * index: Postgres does not derive it from the OR and would walk the primary
 * key from the top of the period, dropping the rows already shown.
 */
function keysetCondition(cursor: JournalCursor, op: 'lt' | 'gt'): Prisma.EventWhereInput[] {
  const occurredAt = new Date(cursor.occurredAt);
  const id = BigInt(cursor.id);
  return [
    { occurredAt: { [op === 'lt' ? 'lte' : 'gte']: occurredAt } },
    { OR: [{ occurredAt: { [op]: occurredAt } }, { occurredAt, id: { [op]: id } }] },
  ];
}

const ALL_KINDS = Object.keys(EVENT_KINDS) as EventKind[];

/**
 * Terminal events whose kind matches (ADR-0049, п. 5): the kind is stored in
 * the row, the category and severity are read from the catalog of kinds — so
 * the filter is the list of matching kinds. Unknown codes are kinds too
 * (`alarm.unknown`, `device.unknown`) and fall into their own category.
 * `'all'` — every kind matches, `null` — none does.
 */
export function kindCondition(
  matches: (definition: EventKindDefinition) => boolean,
): Prisma.EventWhereInput | 'all' | null {
  const picked = ALL_KINDS.filter((kind) => matches(EVENT_KINDS[kind]));
  if (picked.length === ALL_KINDS.length) return 'all';
  return picked.length === 0 ? null : { kind: { in: picked } };
}
