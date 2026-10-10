import { Inject, Injectable } from '@nestjs/common';
import {
  ACCESS_GROUPS_LIMIT,
  AppException,
  formatErrorMessage,
  type AccessGroupDetail,
  type AccessGroupListItem,
  type AccessGroupReference,
  type AccessGroupZoneDto,
  type SaveAccessGroupDto,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { ADVISORY_LOCKS, takeAdvisoryLock } from '../../common/database/advisory-locks';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/database/prisma-errors';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { firstFreeSlot } from '../../common/slots/first-free-slot';
import { PrismaService } from '../../database/prisma.service';
import { SchedulesRepository } from '../schedules/schedules.repository';
import { AuditWriter } from '../audit/audit.writer';
import type { PrismaLike } from '../../database/transaction.types';
import {
  AccessGroupsRepository,
  type AccessGroupWithCount,
  type AccessGroupWithZones,
  type StoredAccessGroupZone,
} from './access-groups.repository';

@Injectable()
export class AccessGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: AccessGroupsRepository,
    private readonly schedules: SchedulesRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  async list(): Promise<AccessGroupListItem[]> {
    const groups = await this.repository.findAll(this.prisma);
    return groups.map(toAccessGroupListItem);
  }

  /**
   * Справочник для формы: нескрытые зоны с текущими дверями и `id`/`name`
   * расписаний, под правом `accessGroups.view` — независимо от того, есть ли у
   * оператора `territories.view`/`schedules.view`. Двери без зоны в форме не нужны:
   * они никого не пускают (ADR-0026, п. 3).
   */
  async reference(): Promise<AccessGroupReference> {
    const [territories, schedules] = await Promise.all([
      this.repository.findReferenceZones(this.prisma),
      this.schedules.findAll(this.prisma),
    ]);
    return {
      territories,
      schedules: schedules.map((schedule) => ({ id: schedule.id, name: schedule.name })),
    };
  }

  async get(id: string): Promise<AccessGroupDetail> {
    const group = await this.repository.findByIdWithZones(this.prisma, id);
    if (!group) throw new AppException('common.notFound');
    return toAccessGroupDetail(group);
  }

  async create(dto: SaveAccessGroupDto, actor: User): Promise<AccessGroupDetail> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Блокировка выстраивает параллельные создания в очередь — иначе
        // два запроса могли бы прочитать одни и те же занятые номера
        // и выбрать один и тот же свободный slot. Затем — accessLayout, в этом
        // порядке (ADR-0026, п. 6): проверка «дверь в зоне строки» против
        // одновременного размещения.
        await takeAdvisoryLock(tx, ADVISORY_LOCKS.accessGroupsCreate);
        await takeAdvisoryLock(tx, ADVISORY_LOCKS.accessLayout);

        await this.assertZonesValid(tx, dto.zones);

        const usedSlots = await this.repository.findUsedSlots(tx);
        const slot = firstFreeSlot(usedSlots, ACCESS_GROUPS_LIMIT);
        if (slot === null) {
          throw new AppException('accessGroup.limitReached', { max: ACCESS_GROUPS_LIMIT });
        }

        const group = await this.repository.create(tx, {
          name: dto.name,
          description: dto.description,
          slot,
        });
        await this.repository.replaceZones(tx, group.id, dto.zones);

        await this.audit.write(tx, {
          type: 'accessGroup.created',
          actor,
          target: { accessGroup: { id: group.id, name: group.name } },
          params: { name: group.name },
        });

        return { result: group };
      }),
    );

    return this.get(created.id);
  }

  async update(id: string, dto: SaveAccessGroupDto, actor: User): Promise<AccessGroupDetail> {
    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Под блокировкой (ADR-0026, п. 6): дверь не перевесят между проверкой
        // «дверь в зоне строки» и коммитом.
        await takeAdvisoryLock(tx, ADVISORY_LOCKS.accessLayout);

        const existing = await this.repository.findById(tx, id);
        if (!existing) throw new AppException('common.notFound');

        await this.assertZonesValid(tx, dto.zones);

        const stored = await this.repository.findStoredZones(tx, id);
        if (existing.name === dto.name && existing.description === dto.description && sameZones(stored, dto.zones)) {
          // Без изменений — без записи в БД и без события: лишняя запись
          // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
          return { result: undefined };
        }

        const updated = await this.repository.update(tx, id, { name: dto.name, description: dto.description });
        await this.repository.replaceZones(tx, id, dto.zones);

        await this.audit.write(tx, {
          type: 'accessGroup.updated',
          actor,
          target: { accessGroup: { id: updated.id, name: updated.name } },
          params: { name: updated.name },
        });

        return { result: undefined };
      }),
    );

    return this.get(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.repository.findById(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Событие пишется до удаления: после delete строки access_group уже
        // нет, и вставка события с accessGroupId упала бы на FK.
        await this.audit.write(tx, {
          type: 'accessGroup.deleted',
          actor,
          target: { accessGroup: { id: existing.id, name: existing.name } },
          params: { name: existing.name },
        });

        await this.repository.deleteById(tx, id);

        return { result: undefined };
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        // Группу доступа держит только personas.access_group_id (шаг 57) —
        // других RESTRICT-ссылок на access_groups в схеме нет.
        throw new AppException('accessGroup.hasPersonas', { name: existing.name });
      }
      throw error;
    }
  }

  /**
   * Проверяет строки до вставки, чтобы ошибка указала на конкретное поле:
   * зоны нескрыты, расписания есть, каждая выбранная дверь **сейчас** стоит в
   * зоне строки. Зоны и расписания — одним запросом на таблицу. P2003 вокруг
   * транзакции (в create/update) страхует от гонки с удалением расписания.
   */
  private async assertZonesValid(tx: PrismaLike, zones: readonly AccessGroupZoneDto[]): Promise<void> {
    if (zones.length === 0) return;

    // Последовательно, а не Promise.all: у транзакции одно соединение.
    const activeZones = await this.repository.findActiveZones(tx, [...new Set(zones.map((zone) => zone.territoryId))]);
    const existingScheduleIds = await this.repository.findExistingScheduleIds(tx, [
      ...new Set(zones.map((zone) => zone.scheduleId)),
    ]);
    const doors = await this.repository.findDoors(tx, [...new Set(zones.flatMap((zone) => zone.deviceIds))]);

    const missing = formatErrorMessage('accessGroup.itemReferenceMissing');
    const fieldErrors: Record<string, string> = {};
    zones.forEach((zone, index) => {
      if (!activeZones.has(zone.territoryId)) fieldErrors[`zones.${index}.territoryId`] = missing;
      if (!existingScheduleIds.has(zone.scheduleId)) fieldErrors[`zones.${index}.scheduleId`] = missing;
    });
    if (Object.keys(fieldErrors).length > 0) {
      throw new AppException('accessGroup.itemReferenceMissing', {}, { fieldErrors });
    }

    for (const [index, zone] of zones.entries()) {
      const field = `zones.${index}.deviceIds`;
      for (const deviceId of zone.deviceIds) {
        const door = doors.get(deviceId);
        // Дверь удалили, пока форма была открыта.
        if (!door) throw new AppException('accessGroup.itemReferenceMissing', {}, { fieldErrors: { [field]: missing } });
        if (door.territoryId !== zone.territoryId) {
          const params = { name: door.name, zone: activeZones.get(zone.territoryId)!, deviceId, territoryId: zone.territoryId };
          throw new AppException('accessGroup.doorNotInZone', params, {
            fieldErrors: { [field]: formatErrorMessage('accessGroup.doorNotInZone', params) },
          });
        }
      }
    }
  }

  /**
   * Переводит нарушение уникального индекса имени в доменную ошибку.
   * fieldErrors.name дублирует текст сообщения: форма подсвечивает
   * поле сама, без отдельной обработки этого кода на клиенте.
   */
  private async wrapUniqueViolation<T>(name: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(
          'accessGroup.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('accessGroup.nameTaken', { name }) }, cause: error },
        );
      }
      if (isForeignKeyViolation(error)) {
        // Расписание или дверь удалили между проверкой и вставкой.
        throw new AppException('accessGroup.itemReferenceMissing', {}, { cause: error });
      }
      throw error;
    }
  }
}

/** Множества строк и выбранных дверей совпадают — порядок не важен. */
function sameZones(stored: readonly StoredAccessGroupZone[], zones: readonly AccessGroupZoneDto[]): boolean {
  const key = (zone: StoredAccessGroupZone | AccessGroupZoneDto) =>
    `${zone.territoryId}:${zone.scheduleId}:${zone.allDoors}:${[...zone.deviceIds].sort().join(',')}`;
  const a = stored.map(key).sort();
  const b = zones.map(key).sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function toAccessGroupListItem(group: AccessGroupWithCount): AccessGroupListItem {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    slot: group.slot,
    zoneCount: group.zoneCount,
    doorCount: group.doorCount,
    updatedAt: group.updatedAt.toISOString(),
  };
}

function toAccessGroupDetail(group: AccessGroupWithZones): AccessGroupDetail {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    slot: group.slot,
    zones: group.zones,
    createdAt: group.createdAt.toISOString(),
    updatedAt: group.updatedAt.toISOString(),
  };
}
