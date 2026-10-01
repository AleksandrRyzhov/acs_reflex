import { Injectable } from '@nestjs/common';
import { ACCESS_EVENT_CATALOG, ACCESS_EVENTS_PAGE_SIZE, DOOR_ALARM_CODES, type AccessEventCategory, type AccessEventsCursor } from '@reflex/shared';
import type { AccessEvent, Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/** Parsed filters of the journal of passages; department ids already expanded to their subtrees. */
export interface AccessEventsFilter {
  readonly from: Date;
  readonly to: Date | undefined;
  readonly deviceIds: readonly string[] | undefined;
  readonly personaIds: readonly string[] | undefined;
  readonly departmentIds: readonly string[] | undefined;
  readonly categories: readonly AccessEventCategory[] | undefined;
  /** 1 — in, 2 — out (ADR-0015, п. 11). */
  readonly direction: 1 | 2 | undefined;
  readonly cursor: AccessEventsCursor | undefined;
  /** Only rows strictly newer than this key — the live tail of the journal. */
  readonly after: AccessEventsCursor | undefined;
}

/**
 * Reading `access_events` — the journal of passages (step 103). No method
 * here writes: the table is written by ingestion only (DeviceEventsRepository,
 * INSERT; CLAUDE.md, «Устройства», п. 6).
 */
@Injectable()
export class AccessEventsRepository {
  /** One row more than a page — the service learns from it whether there is a next one. */
  async findPage(db: PrismaLike, filter: AccessEventsFilter): Promise<AccessEvent[]> {
    const categories = filter.categories === undefined ? undefined : categoryCondition(filter.categories);
    // A filter list that selects nothing (no category has codes, a department
    // without a subtree) is a legal empty answer, not "no filter".
    if (categories === null) return [];
    for (const list of [filter.deviceIds, filter.personaIds, filter.departmentIds]) if (list?.length === 0) return [];

    const and: Prisma.AccessEventWhereInput[] = [
      { occurredAt: filter.to ? { gte: filter.from, lte: filter.to } : { gte: filter.from } },
    ];
    if (filter.deviceIds) and.push({ deviceId: { in: [...filter.deviceIds] } });
    if (filter.personaIds) and.push({ personaId: { in: [...filter.personaIds] } });
    if (filter.departmentIds) and.push({ departmentId: { in: [...filter.departmentIds] } });
    if (filter.direction) and.push({ direction: filter.direction });
    if (categories) and.push(categories);
    if (filter.cursor) and.push({ OR: keysetCondition(filter.cursor, 'lt') });
    if (filter.after) and.push({ OR: keysetCondition(filter.after, 'gt') });

    return db.accessEvent.findMany({
      where: { AND: and },
      // The primary key, newest first: a total order, so rows of one second
      // are neither repeated nor skipped between pages.
      orderBy: [{ occurredAt: 'desc' }, { deviceId: 'desc' }, { serialNo: 'desc' }],
      take: ACCESS_EVENTS_PAGE_SIZE + 1,
    });
  }

  /**
   * Door alarms the server received since `receivedSince` (step 105), newest
   * first. `occurredSince` bounds the scan by the partition key and its index —
   * `received_at` has no index, and the table is the biggest in the system.
   */
  async findRecentDoorAlarms(
    db: PrismaLike,
    window: { readonly occurredSince: Date; readonly receivedSince: Date; readonly limit: number },
  ): Promise<AccessEvent[]> {
    return db.accessEvent.findMany({
      where: {
        occurredAt: { gte: window.occurredSince },
        receivedAt: { gte: window.receivedSince },
        OR: DOOR_ALARM_CODES.map(({ major, minor }) => ({ major, minor })),
      },
      orderBy: [{ occurredAt: 'desc' }, { deviceId: 'desc' }, { serialNo: 'desc' }],
      take: window.limit,
    });
  }

  /**
   * Refusals of unknown cards since `occurredSince`, newest first (step 124).
   * Bounded by the partition key and its index, like the door alarms; one
   * card presented many times is many rows — the caller keeps the newest.
   */
  async findRecentUnknownCards(
    db: PrismaLike,
    window: { readonly occurredSince: Date; readonly limit: number },
  ): Promise<Array<Pick<AccessEvent, 'cardNo' | 'deviceId' | 'deviceNameSnapshot' | 'occurredAt'>>> {
    return db.accessEvent.findMany({
      where: { occurredAt: { gte: window.occurredSince }, ...UNKNOWN_CARD, cardNo: { not: null } },
      select: { cardNo: true, deviceId: true, deviceNameSnapshot: true, occurredAt: true },
      orderBy: [{ occurredAt: 'desc' }, { deviceId: 'desc' }, { serialNo: 'desc' }],
      take: window.limit,
    });
  }
}

/**
 * «Card not registered» (0x5/0x09): the terminal read a card it does not know —
 * the fallback of the card capture (step 124; stage2 plan, «Снятие фото и карты
 * терминалом»).
 */
const UNKNOWN_CARD = { major: 0x5, minor: 0x09 } as const;

/**
 * Rows on one side of the key in `(occurredAt, deviceId, serialNo)` order:
 * `lt` — strictly older (the next page of `desc`), `gt` — strictly newer.
 */
function keysetCondition(cursor: AccessEventsCursor, op: 'lt' | 'gt'): Prisma.AccessEventWhereInput[] {
  const occurredAt = new Date(cursor.occurredAt);
  return [
    { occurredAt: { [op]: occurredAt } },
    { occurredAt, deviceId: { [op]: cursor.deviceId } },
    { occurredAt, deviceId: cursor.deviceId, serialNo: { [op]: BigInt(cursor.serialNo) } },
  ];
}

/**
 * Categories as codes. The category is not stored (ADR-0015, п. 9: the
 * catalog changes without migrations), so the filter is the catalog's codes
 * of those categories — plus the codes the catalog does not know, which
 * `describeAccessEvent` puts by `major`: 0x1 — `alarm`, anything else —
 * `device`. `null` — the categories have no codes at all.
 */
export function categoryCondition(categories: readonly AccessEventCategory[]): Prisma.AccessEventWhereInput | null {
  const wanted = new Set(categories);
  const or: Prisma.AccessEventWhereInput[] = [];
  const known: Prisma.AccessEventWhereInput[] = [];

  for (const [majorKey, minors] of Object.entries(ACCESS_EVENT_CATALOG)) {
    const major = Number(majorKey);
    const all = Object.keys(minors).map(Number);
    known.push({ major, minor: { in: all } });
    const picked = all.filter((minor) => wanted.has(minors[minor]!.category));
    if (picked.length > 0) or.push({ major, minor: { in: picked } });
  }

  const unknown = { NOT: { OR: known } };
  if (wanted.has('alarm')) or.push({ AND: [{ major: 0x1 }, unknown] });
  if (wanted.has('device')) or.push({ AND: [{ major: { not: 0x1 } }, unknown] });

  return or.length === 0 ? null : { OR: or };
}
