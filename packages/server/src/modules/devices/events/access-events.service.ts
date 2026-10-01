import { Injectable } from '@nestjs/common';
import {
  ACCESS_EVENTS_DEFAULT_RANGE_HOURS,
  ACCESS_EVENTS_PAGE_SIZE,
  describeAccessEvent,
  formatAccessEventCode,
  personaFullName,
  type AccessEventEntry,
  type AccessEventsPage,
  type AccessEventsQueryDto,
} from '@reflex/shared';
import type { AccessEvent } from '../../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PersonasRepository } from '../../personas/personas.repository';
import { DevicesRepository } from '../devices.repository';
import { AccessEventsRepository } from './access-events.repository';
import { PassagePhotoStorage, passagePhotoKeyOfRow, type PassagePhotoKey } from './passage-photo-storage';

const DIRECTIONS = { in: 1, out: 2 } as const;
const DIRECTION_NAMES = { 1: 'in', 2: 'out' } as const;

/** Door alarms received within this are "fresh" (step 105, `getDoorAlarms`). */
export const DOOR_ALARMS_FRESH_MS = 10 * 60_000;
/** A door flapping for ten minutes is not twenty notifications worth reading one by one. */
const DOOR_ALARMS_LIMIT = 20;

/**
 * The journal of passages (step 103; stage2 plan, «Журнал проходов»).
 * Read only — `access_events` is written by ingestion alone.
 *
 * What a row does not keep is resolved on reading, one query per kind for
 * the whole page: the name of the person (deleted ones too — ADR-0015,
 * п. 8), of the department, the device's current name, the event's title
 * and category from the catalog (п. 9), the photo if its file is there.
 */
@Injectable()
export class AccessEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: AccessEventsRepository,
    private readonly personas: PersonasRepository,
    private readonly departments: DepartmentsRepository,
    private readonly devices: DevicesRepository,
    private readonly photos: PassagePhotoStorage,
  ) {}

  async getPage(query: AccessEventsQueryDto): Promise<AccessEventsPage> {
    const departmentIds = query.departments
      ? await this.departments.findSubtreeIdsMany(this.prisma, query.departments)
      : undefined;

    const rows = await this.repository.findPage(this.prisma, {
      from: query.from ? new Date(query.from) : defaultFrom(query),
      to: query.to ? new Date(query.to) : undefined,
      deviceIds: query.devices,
      personaIds: query.personas,
      departmentIds,
      categories: query.categories,
      direction: query.direction ? DIRECTIONS[query.direction] : undefined,
      cursor: query.cursor,
      after: query.after,
    });

    const hasMore = rows.length > ACCESS_EVENTS_PAGE_SIZE;
    const page = hasMore ? rows.slice(0, ACCESS_EVENTS_PAGE_SIZE) : rows;
    const last = page.at(-1);

    return {
      items: await this.toEntries(page),
      nextCursor:
        hasMore && last
          ? { occurredAt: last.occurredAt.toISOString(), deviceId: last.deviceId, serialNo: last.serialNo.toString() }
          : null,
    };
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
  async getDoorAlarms(): Promise<AccessEventEntry[]> {
    const now = Date.now();
    const rows = await this.repository.findRecentDoorAlarms(this.prisma, {
      receivedSince: new Date(now - DOOR_ALARMS_FRESH_MS),
      // A catch-up older than a day is history, not an alarm to act on.
      occurredSince: new Date(now - ACCESS_EVENTS_DEFAULT_RANGE_HOURS * 3_600_000),
      limit: DOOR_ALARMS_LIMIT,
    });
    return this.toEntries(rows);
  }

  private async toEntries(rows: readonly AccessEvent[]): Promise<AccessEventEntry[]> {
    const ids = (pick: (row: AccessEvent) => string | null) => rows.flatMap((row) => pick(row) ?? []);
    const [personas, departments, devices, photos] = await Promise.all([
      this.personas.findNamesByIdsIncludingDeleted(this.prisma, ids((row) => row.personaId)),
      this.departments.findNamesByIds(this.prisma, ids((row) => row.departmentId)),
      this.devices.findNamesByIds(this.prisma, ids((row) => row.deviceId)),
      // A file check per row: 50 `access` calls on a local disk, no database.
      Promise.all(rows.map((row) => this.photos.find(passagePhotoKeyOfRow(row)))),
    ]);

    return rows.map((row, index) => {
      const definition = describeAccessEvent(row.major, row.minor);
      const persona = row.personaId === null ? undefined : personas.get(row.personaId);
      const key = passagePhotoKeyOfRow(row);
      return {
        deviceId: row.deviceId,
        serialNo: row.serialNo.toString(),
        occurredAt: row.occurredAt.toISOString(),
        deviceReportedAt: row.deviceReportedAt?.toISOString() ?? null,
        receivedAt: row.receivedAt.toISOString(),
        major: row.major,
        minor: row.minor,
        code: formatAccessEventCode(row.major, row.minor),
        category: definition.category,
        severity: definition.severity,
        title: definition.title,
        deviceName: devices.get(row.deviceId) ?? row.deviceNameSnapshot,
        personaId: row.personaId,
        personaName: persona ? personaFullName(persona) : null,
        personaDeleted: persona?.deleted ?? false,
        departmentId: row.departmentId,
        departmentName: row.departmentId === null ? null : (departments.get(row.departmentId) ?? null),
        employeeNo: row.employeeNo,
        deviceUserName: row.deviceUserName,
        cardNo: row.cardNo,
        verifyMode: row.verifyMode,
        attendanceStatus: row.attendanceStatus,
        doorNo: row.doorNo,
        readerNo: row.readerNo,
        // CHECK access_events_direction keeps the column to 1, 2 or NULL.
        direction: row.direction === null ? null : DIRECTION_NAMES[row.direction as 1 | 2],
        photoUrl: photos[index] === null ? null : passagePhotoUrl(key),
        photoExpired: photos[index] === null && this.photos.isPastRetention(key),
      };
    });
  }
}

/**
 * Without `from`: the last day — or, for the live tail (`after`), from the
 * key itself. A page left open longer than a day still gets every row above
 * its top one, and the bound keeps the scan on the newest partitions.
 */
function defaultFrom(query: AccessEventsQueryDto): Date {
  if (query.after) return new Date(query.after.occurredAt);
  return new Date(Date.now() - ACCESS_EVENTS_DEFAULT_RANGE_HOURS * 3_600_000);
}

/** The photo route of AccessEventsController (step 102). */
export function passagePhotoUrl(key: PassagePhotoKey): string {
  return `/api/access-events/${key.deviceId}/${key.serialNo}/${Math.floor(key.deviceTime.getTime() / 1000)}/photo`;
}
