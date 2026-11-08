import { Injectable } from '@nestjs/common';
import {
  AppException,
  MISSED_CALLS_LIMIT,
  MISSED_CALLS_MAX_DAYS,
  type IntercomCallMissReason,
  type IntercomCallOrigin,
  type MissedCallView,
  type MissedCallsQueryDto,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { PermissionsService } from '../../permissions/permissions.service';
import { IntercomMissedCallsRepository, type StoredMissedCall } from './intercom-missed-calls.repository';
import { IntercomSnapshotStore } from './intercom-snapshot-store';

const DAY_MS = 24 * 60 * 60_000;

/** Пропущенные вызовы (шаг 217): свои — адресату, все — с `intercom.manage`. */
@Injectable()
export class IntercomMissedCallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: IntercomMissedCallsRepository,
    private readonly store: IntercomSnapshotStore,
    private readonly permissions: PermissionsService,
  ) {}

  async list(user: User, query: MissedCallsQueryDto, now: number = Date.now()): Promise<MissedCallView[]> {
    const all = query.all === '1';
    if (all && !(await this.permissions.has(user, 'intercom.manage'))) throw new AppException('permission.denied');
    const floor = now - MISSED_CALLS_MAX_DAYS * DAY_MS;
    const since = query.since ? Math.max(new Date(query.since).getTime(), floor) : floor;
    const rows = await this.repository.list(this.prisma, {
      userId: all ? null : user.id,
      since: new Date(since),
      limit: MISSED_CALLS_LIMIT,
    });
    return rows.map((row) => this.toView(row, now));
  }

  /**
   * JPEG снимка. Не адресат без `intercom.manage`, нет снимка, срок вышел или
   * файла нет — одна и та же 404: чужой пропущенный не отличить от несуществующего.
   */
  async snapshot(user: User, id: string): Promise<Buffer> {
    const found = await this.repository.findForUser(this.prisma, id, user.id);
    if (!found) throw new AppException('intercom.snapshotNotFound');
    if (!found.recipient && !(await this.permissions.has(user, 'intercom.manage'))) {
      throw new AppException('intercom.snapshotNotFound');
    }
    if (!found.call.hasSnapshot) throw new AppException('intercom.snapshotNotFound');
    const jpeg = await this.store.read(found.call.id, found.call.occurredAt);
    if (!jpeg) throw new AppException('intercom.snapshotNotFound');
    return jpeg;
  }

  private toView(row: StoredMissedCall, now: number): MissedCallView {
    return {
      id: row.id,
      occurredAt: row.occurredAt.toISOString(),
      device: { id: row.deviceId, name: row.deviceNameSnapshot },
      number: { id: row.numberId, number: row.numberSnapshot, name: row.numberNameSnapshot },
      origin: row.origin as IntercomCallOrigin,
      reason: row.reason as IntercomCallMissReason,
      ringSeconds: row.ringSeconds,
      hasSnapshot: row.hasSnapshot && this.store.withinRetention(row.occurredAt, now),
    };
  }
}
