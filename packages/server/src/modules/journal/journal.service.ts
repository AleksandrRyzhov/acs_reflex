import { Injectable } from '@nestjs/common';
import {
  EVENT_CATALOG,
  JOURNAL_DEFAULT_RANGE_HOURS,
  JOURNAL_PAGE_SIZE,
  PASSAGE_OUTCOMES_RECENT_MINUTES,
  acsCategoryOf,
  acsJournalType,
  EVENT_KINDS,
  eventKindTitle,
  eventSeverity,
  isAcsJournalType,
  isEventType,
  journalEventTypes,
  missedCallSnapshotUrl,
  personaFullName,
  storedEventKind,
  type EventKindCategory,
  type AccessJournalEntry,
  type AuditJournalEntry,
  type EventSeverity,
  type JournalEntry,
  type JournalEventType,
  type JournalPage,
  type JournalQueryDto,
  type PassageOutcomeMark,
  type Permission,
} from '@reflex/shared';
import type { Event } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { DepartmentsRepository } from '../departments/departments.repository';
import { DevicesRepository } from '../devices/devices.repository';
import { PassagePhotoStorage, passagePhotoKeyOfRow, type PassagePhotoKey } from '../devices/events/passage-photo-storage';
import { PassageOutcomesRepository, passageKeyString } from '../devices/passages/passage-outcomes.repository';
import { AUDIT_ENTITY_TYPES } from '../audit/audit.writer';
import { EventsArchiveState } from '../events/events-archive-state';
import { rawEventCode } from '../events/raw-event-code';
import { IntercomMissedCallsRepository } from '../intercom/missed/intercom-missed-calls.repository';
import { IntercomSnapshotStore } from '../intercom/missed/intercom-snapshot-store';
import { PersonasRepository } from '../personas/personas.repository';
import { TerritoriesRepository } from '../territories/territories.repository';
import { movementTerritoryIds, toTerritoryMovement } from '../territories/territory-movement';
import { JournalRepository, type AuditSelection, type JournalFilter } from './journal.repository';

/** Door alarms received within this are "fresh" (step 105, `getDoorAlarms`). */
export const DOOR_ALARMS_FRESH_MS = 10 * 60_000;
/** Accesses decided in ten minutes at the busiest door of a site, with room to spare. */
const RECENT_OUTCOMES_LIMIT = 500;
/** A door flapping for ten minutes is not twenty notifications worth reading one by one. */
const DOOR_ALARMS_LIMIT = 20;

/**
 * Which door alarms are "fresh" — one definition for the journal's
 * notifications and the photo control's red frame (step 198).
 */
export function doorAlarmsWindow(now: number): { occurredSince: Date; receivedSince: Date; limit: number } {
  return {
    receivedSince: new Date(now - DOOR_ALARMS_FRESH_MS),
    // A catch-up older than a day is history, not an alarm to act on.
    occurredSince: new Date(now - JOURNAL_DEFAULT_RANGE_HOURS * 3_600_000),
    limit: DOOR_ALARMS_LIMIT,
  };
}

/** An event of the terminal's log: `type IS NULL` (ADR-0023, п. 1). */
type AccessRow = Event & { deviceId: string; serialNo: bigint; receivedAt: Date };

function isAccessRow(row: Event): row is AccessRow {
  return row.type === null;
}

/**
 * The single journal (ADR-0023): operators' actions and the terminals' logs
 * in one feed. Read only — `events` is written by `AuditWriter` and by
 * ingestion, INSERT alone.
 *
 * What a row does not keep is resolved on reading, one query per kind for
 * the whole page: names of personas (deleted ones too — ADR-0015, п. 8),
 * departments and devices as they are now, falling back to the row's
 * snapshot when the entity is gone; titles, categories and severities from
 * the catalogs; the photo of a passage if its file is there.
 */
@Injectable()
export class JournalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: JournalRepository,
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly devices: DevicesRepository,
    private readonly photos: PassagePhotoStorage,
    private readonly outcomes: PassageOutcomesRepository,
    private readonly territories: TerritoriesRepository,
    private readonly missedCalls: IntercomMissedCallsRepository,
    private readonly snapshots: IntercomSnapshotStore,
    private readonly archive: EventsArchiveState,
  ) {}

  async getPage(query: JournalQueryDto, operatorPermissions: ReadonlySet<Permission>): Promise<JournalPage> {
    const departmentIds = query.departments
      ? await this.departments.findSubtreeIdsMany(this.prisma, query.departments)
      : undefined;

    const filter: JournalFilter = {
      from: query.from ? new Date(query.from) : defaultFrom(query),
      to: query.to ? new Date(query.to) : undefined,
      ...selectKinds(query, operatorPermissions),
      personaIds: query.personas,
      deviceIds: query.devices,
      departmentIds,
      territoryIds: query.territories,
      actorIds: query.actors,
      search: query.search,
      cursor: query.cursor,
      after: query.after,
    };

    const boundary = this.archive.boundary();
    // Живой хвост всегда свежий (ADR-0047, п. 18): `archive` при `after` не действует,
    // и «раньше границы» — не его вопрос: строки хвоста новее его ключа.
    const reachesArchive = !query.after && boundary !== null && filter.from < boundary;
    const withArchive = reachesArchive && query.archive;

    const rows = withArchive ? await this.readWithArchive(filter, boundary!) : await this.repository.findPage(this.prisma, filter);
    const hasMore = rows.length > JOURNAL_PAGE_SIZE;
    const page = hasMore ? rows.slice(0, JOURNAL_PAGE_SIZE) : rows;
    const last = page.at(-1);

    return {
      items: await this.toEntries(page),
      nextCursor: hasMore && last ? { occurredAt: last.occurredAt.toISOString(), id: last.id.toString() } : null,
      archive: {
        boundary: boundary === null ? null : boundary.toISOString().slice(0, 10),
        skipped: reachesArchive && !query.archive,
      },
    };
  }

  /**
   * Страница с архивом (ADR-0047, п. 18): сначала `events`, остаток — из
   * `events_archive` тем же фильтром и курсором. Архив целиком старше границы,
   * оперативный журнал — с неё (п. 11), поэтому склейка уже в порядке
   * `(occurred_at, id)` по убыванию. Курсор раньше границы (следующая страница
   * после перехода) — `events` не читается: всё старше курсора — в архиве.
   */
  private async readWithArchive(filter: JournalFilter, boundary: Date): Promise<Event[]> {
    const inArchive = filter.cursor !== undefined && new Date(filter.cursor.occurredAt) < boundary;
    const live = inArchive ? [] : await this.repository.findPage(this.prisma, filter, 'events');
    if (live.length > JOURNAL_PAGE_SIZE) return live;
    const archived = await this.repository.findPage(this.prisma, filter, 'events_archive', JOURNAL_PAGE_SIZE + 1 - live.length);
    return [...live, ...archived];
  }

  /**
   * Fresh door alarms for the notification (step 105), newest first.
   *
   * "Fresh" is by the time the server received the alarm, not by when it
   * happened: an alarm fetched on catching up after the device was offline
   * is news to the operator too — the notification shows when it happened.
   * The window is long enough to cover an SSE reconnect (the client rereads
   * this after one, TRANSIENT_INVALIDATION_KEYS) and short enough that
   * opening the app does not replay the day. Older alarms are in the journal.
   */
  async getDoorAlarms(): Promise<AccessJournalEntry[]> {
    const rows = await this.repository.findRecentDoorAlarms(this.prisma, doorAlarmsWindow(Date.now()));
    const entries = await this.toEntries(rows);
    return entries.filter((entry): entry is AccessJournalEntry => entry.kind === 'access');
  }

  /**
   * Outcomes decided for accesses of the last minutes (ADR-0024). Only
   * `passage_outcomes` — no journal page, no photo files: the live feed asks
   * this on every decided access. Not filtered by the feed's filters: the
   * client marks only the rows it shows, and rows of other devices cost a few bytes.
   */
  async getRecentPassageOutcomes(): Promise<PassageOutcomeMark[]> {
    const from = new Date(Date.now() - PASSAGE_OUTCOMES_RECENT_MINUTES * 60_000);
    const rows = await this.outcomes.findSince(this.prisma, from, RECENT_OUTCOMES_LIMIT);
    return rows.map((row) => ({
      deviceId: row.deviceId,
      occurredAt: row.occurredAt.toISOString(),
      serialNo: row.serialNo.toString(),
      outcome: row.outcome,
    }));
  }

  private async toEntries(rows: readonly Event[]): Promise<JournalEntry[]> {
    const ids = (pick: (row: Event) => string | null) => rows.flatMap((row) => pick(row) ?? []);
    const [personas, departments, devices, photos, outcomes, territories, snapshots] = await Promise.all([
      this.personas.findNamesByIdsIncludingDeleted(this.prisma, ids((row) => row.personaId)),
      this.departments.findNamesByIds(this.prisma, ids((row) => row.departmentId)),
      this.devices.findNamesByIds(this.prisma, ids((row) => row.deviceId)),
      // A file check per passage: up to 50 `access` calls on a local disk, no database.
      Promise.all(rows.map((row) => (isAccessRow(row) ? this.photos.find(passagePhotoKeyOfRow(row)) : null))),
      // Passages confirmed or abandoned by the door sensor (ADR-0024); one query for the page.
      this.outcomes.findByPassages(
        this.prisma,
        rows.filter(isAccessRow).filter((row) => EVENT_KINDS[storedEventKind(row.kind)].category === 'passage'),
      ),
      // Hidden zones too: a row refers to its zone forever (ADR-0025, п. 3).
      this.territories.findNamesByIdsIncludingDeleted(this.prisma, movementTerritoryIds(rows)),
      // Caller snapshots of missed intercom calls (step 217): one query for the page, by the age, no file check.
      this.snapshotUrls(rows),
    ]);

    return rows.map((row, index) => {
      const persona = row.personaId === null ? undefined : personas.get(row.personaId);
      const deviceName = row.deviceId === null ? undefined : devices.get(row.deviceId);
      const common = {
        id: row.id.toString(),
        occurredAt: row.occurredAt.toISOString(),
        personaId: row.personaId,
        personaName: persona ? personaFullName(persona) : row.personaNameSnapshot,
        personaDeleted: persona?.deleted ?? false,
        departmentId: row.departmentId,
        departmentName: (row.departmentId === null ? undefined : departments.get(row.departmentId)) ?? row.departmentNameSnapshot,
        deviceId: row.deviceId,
        deviceName: deviceName ?? row.deviceNameSnapshot,
        deviceDeleted: row.deviceId !== null && deviceName === undefined,
      };

      if (!isAccessRow(row)) return toAuditEntry(row, common, snapshots.get(row.id) ?? null);

      const eventKind = storedEventKind(row.kind);
      const definition = EVENT_KINDS[eventKind];
      const code = rawEventCode(row);
      const key = passagePhotoKeyOfRow(row);
      const entry: AccessJournalEntry = {
        ...common,
        kind: 'access',
        type: acsJournalType(definition.category),
        title: eventKindTitle(eventKind, code),
        severity: definition.severity,
        deviceId: row.deviceId,
        // The constraint events_kind keeps the snapshot on every terminal row.
        deviceName: deviceName ?? row.deviceNameSnapshot!,
        serialNo: row.serialNo.toString(),
        // The constraint events_kind keeps the vendor code on every terminal row.
        code: code ?? '',
        category: definition.category,
        deviceReportedAt: row.deviceReportedAt?.toISOString() ?? null,
        receivedAt: row.receivedAt.toISOString(),
        employeeNo: row.employeeNo,
        deviceUserName: row.deviceUserName,
        // Only when the card is what was presented: a face access carries the persona's card too.
        cardNo: definition.byCard ? row.cardNo : null,
        verifyMode: row.verifyMode,
        attendanceStatus: row.attendanceStatus,
        doorNo: row.doorNo,
        readerNo: row.readerNo,
        photoUrl: photos[index] ? journalPhotoUrl(key) : null,
        photoExpired: !photos[index] && this.photos.isPastRetention(key),
        passageOutcome: outcomes.get(passageKeyString(row)) ?? null,
        movement: toTerritoryMovement(row, territories),
      };
      return entry;
    });
  }

  private async snapshotUrls(rows: readonly Event[]): Promise<Map<bigint, string>> {
    const byCall = new Map<string, bigint>();
    for (const row of rows) {
      if (row.type === 'intercom.callMissed' && row.entityType === AUDIT_ENTITY_TYPES.intercomMissedCall && row.entityId) {
        byCall.set(row.entityId, row.id);
      }
    }
    const urls = new Map<bigint, string>();
    if (byCall.size === 0) return urls;
    const now = Date.now();
    for (const call of await this.missedCalls.findWithSnapshot(this.prisma, [...byCall.keys()])) {
      const rowId = byCall.get(call.id);
      if (rowId !== undefined && this.snapshots.withinRetention(call.occurredAt, now)) urls.set(rowId, missedCallSnapshotUrl(call.id));
    }
    return urls;
  }
}

type CommonFields = Omit<AuditJournalEntry, 'kind' | 'type' | 'title' | 'severity' | 'summary' | AuditOnly>;
type AuditOnly =
  | 'actorUserId'
  | 'actorName'
  | 'actorLogin'
  | 'userId'
  | 'userLogin'
  | 'accessGroupId'
  | 'accessGroupName'
  | 'scheduleId'
  | 'scheduleName'
  | 'affectedCount'
  | 'photoUrl';

/** A type the catalog no longer has is shown as written, with no severity of its own. */
function toAuditEntry(row: Event, common: CommonFields, photoUrl: string | null): AuditJournalEntry {
  const type = row.type!;
  const known = isEventType(type);
  return {
    ...common,
    kind: 'audit',
    type,
    title: known ? EVENT_CATALOG[type].title : type,
    severity: known ? eventSeverity(type) : 'info',
    // The constraint events_kind keeps the summary on every audit row.
    summary: row.summary!,
    actorUserId: row.actorUserId,
    actorName: row.actorNameSnapshot,
    actorLogin: row.actorLoginSnapshot,
    userId: row.userId,
    userLogin: row.userLoginSnapshot,
    accessGroupId: row.accessGroupId,
    accessGroupName: row.accessGroupNameSnapshot,
    scheduleId: row.scheduleId,
    scheduleName: row.scheduleNameSnapshot,
    affectedCount: row.affectedCount,
    photoUrl,
  };
}

/**
 * Which rows the query may return. Audit types are what the operator may see
 * (`requiredPermission` of each type — sign-in attempts only with
 * `users.view`, ADR-0023, п. 8) narrowed by the types and severities asked
 * for; terminal events — by category and severity from the catalog of kinds.
 * The visibility is decided here, on the server, even for types the client
 * names explicitly.
 */
function selectKinds(
  query: JournalQueryDto,
  permissions: ReadonlySet<Permission>,
): Pick<JournalFilter, 'audit' | 'access'> {
  const severities = query.severities ? new Set<EventSeverity>(query.severities) : null;
  const sources = query.sources ? new Set(query.sources) : null;

  const requestedAudit = query.types?.filter((type): type is JournalEventType => !isAcsJournalType(type));
  const requestedCategories = query.types?.filter(isAcsJournalType).map(acsCategoryOf);

  let audit: AuditSelection | null = null;
  const operator = !sources || sources.has('operator');
  const system = !sources || sources.has('system');
  // An audit entry has no "where" (ADR-0025, п. 8): the zone filter is terminal events alone.
  if ((operator || system) && !query.territories) {
    let types = journalEventTypes(permissions);
    if (requestedAudit) types = types.filter((type) => requestedAudit.includes(type));
    if (severities) types = types.filter((type) => severities.has(eventSeverity(type)));
    audit = { types, actor: operator && system ? 'any' : operator ? 'operator' : 'system' };
  }

  let access: JournalFilter['access'] = null;
  if (!sources || sources.has('access')) {
    const categories = requestedCategories ? new Set<EventKindCategory>(requestedCategories) : null;
    // A types filter of audit types alone asks for no terminal events.
    if (!query.types || categories!.size > 0) {
      access = (definition) =>
        (!categories || categories.has(definition.category)) && (!severities || severities.has(definition.severity));
    }
  }

  return { audit, access };
}

/**
 * Without `from`: the last day — or, for the live tail (`after`), from the
 * key itself. A page left open longer than a day still gets every row above
 * its top one, and the bound keeps the scan on the newest partitions.
 */
function defaultFrom(query: JournalQueryDto): Date {
  if (query.after) return new Date(query.after.occurredAt);
  return new Date(Date.now() - JOURNAL_DEFAULT_RANGE_HOURS * 3_600_000);
}

/** The photo route of JournalController (step 102). */
export function journalPhotoUrl(key: PassagePhotoKey): string {
  return `/api/events/${key.deviceId}/${key.serialNo}/${Math.floor(key.deviceTime.getTime() / 1000)}/photo`;
}
