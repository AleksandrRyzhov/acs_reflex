import { Inject, Injectable } from '@nestjs/common';
import {
  ACCESS_GROUPS_LIMIT,
  AppException,
  formatErrorMessage,
  type AccessGroupDetail,
  type AccessGroupListItem,
  type AccessGroupReference,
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
import { DevicesRepository } from '../devices/devices.repository';
import { SchedulesRepository } from '../schedules/schedules.repository';
import { AuditWriter } from '../audit/audit.writer';
import {
  AccessGroupsRepository,
  type AccessGroupItemInput,
  type AccessGroupWithCount,
  type AccessGroupWithItems,
} from './access-groups.repository';

@Injectable()
export class AccessGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: AccessGroupsRepository,
    private readonly devices: DevicesRepository,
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
   * Справочник для формы: только `id`/`name` устройств и расписаний,
   * под правом `accessGroups.view` — независимо от того, есть ли у оператора
   * `devices.view`/`schedules.view`. См. «Проблема прав в форме» в задании шага.
   */
  async reference(): Promise<AccessGroupReference> {
    const [devices, schedules] = await Promise.all([
      this.devices.findAll(this.prisma),
      this.schedules.findAll(this.prisma),
    ]);
    return {
      devices: devices.map((device) => ({ id: device.id, name: device.name })),
      schedules: schedules.map((schedule) => ({ id: schedule.id, name: schedule.name })),
    };
  }

  async get(id: string): Promise<AccessGroupDetail> {
    const group = await this.repository.findByIdWithItems(this.prisma, id);
    if (!group) throw new AppException('common.notFound');
    return toAccessGroupDetail(group);
  }

  async create(dto: SaveAccessGroupDto, actor: User): Promise<AccessGroupDetail> {
    const created = await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Блокировка выстраивает параллельные создания в очередь — иначе
        // два запроса могли бы прочитать одни и те же занятые номера
        // и выбрать один и тот же свободный slot.
        await takeAdvisoryLock(tx, ADVISORY_LOCKS.accessGroupsCreate);

        await this.assertItemsReferenceExisting(tx, dto.items);

        const usedSlots = await this.repository.findUsedSlots(tx);
        const slot = firstFreeSlot(usedSlots, ACCESS_GROUPS_LIMIT);
        if (slot === null) {
          throw new AppException('accessGroup.limitReached', { max: ACCESS_GROUPS_LIMIT });
        }

        const group = await this.repository.create(tx, {
          name: dto.name,
          description: dto.description,
          slot,
          items: dto.items,
        });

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
    const existing = await this.repository.findByIdWithItems(this.prisma, id);
    if (!existing) throw new AppException('common.notFound');

    if (isUnchanged(existing, dto)) {
      // Без изменений — без записи в БД и без события: лишняя запись
      // на SD-карту и мусор в журнале ради операции, которая ничего не меняет.
      return toAccessGroupDetail(existing);
    }

    await this.wrapUniqueViolation(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        // Сначала `update` самой группы — блокировка строки на случай
        // двух параллельных сохранений (см. приём с расписаниями, шаг 51).
        await this.assertItemsReferenceExisting(tx, dto.items);

        const updated = await this.repository.replace(tx, id, {
          name: dto.name,
          description: dto.description,
          items: dto.items,
        });

        await this.audit.write(tx, {
          type: 'accessGroup.updated',
          actor,
          target: { accessGroup: { id: updated.id, name: updated.name } },
          params: { name: updated.name },
        });

        return { result: updated };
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
   * Проверяет, что все устройства и расписания из состава существуют,
   * до вставки — так сообщение об ошибке указывает на конкретный элемент.
   * P2003 вокруг транзакции (в create/update) страхует от гонки, когда
   * ссылка исчезла между этой проверкой и коммитом.
   */
  private async assertItemsReferenceExisting(
    tx: Parameters<AccessGroupsRepository['findExistingDeviceIds']>[0],
    items: AccessGroupItemInput[],
  ): Promise<void> {
    if (items.length === 0) return;

    const deviceIds = [...new Set(items.map((item) => item.deviceId))];
    const scheduleIds = [...new Set(items.map((item) => item.scheduleId))];
    const [existingDeviceIds, existingScheduleIds] = await Promise.all([
      this.repository.findExistingDeviceIds(tx, deviceIds),
      this.repository.findExistingScheduleIds(tx, scheduleIds),
    ]);

    const fieldErrors: Record<string, string> = {};
    items.forEach((item, index) => {
      if (!existingDeviceIds.has(item.deviceId)) {
        fieldErrors[`items.${index}.deviceId`] = formatErrorMessage('accessGroup.itemReferenceMissing');
      }
      if (!existingScheduleIds.has(item.scheduleId)) {
        fieldErrors[`items.${index}.scheduleId`] = formatErrorMessage('accessGroup.itemReferenceMissing');
      }
    });

    if (Object.keys(fieldErrors).length > 0) {
      throw new AppException('accessGroup.itemReferenceMissing', {}, { fieldErrors });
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
        // Устройство/расписание удалили между проверкой и вставкой.
        throw new AppException('accessGroup.itemReferenceMissing', {}, { cause: error });
      }
      throw error;
    }
  }
}

function isUnchanged(existing: AccessGroupWithItems, dto: SaveAccessGroupDto): boolean {
  if (existing.name !== dto.name) return false;
  if (existing.description !== dto.description) return false;
  return sameItems(existing.items, dto.items);
}

function sameItems(
  a: AccessGroupWithItems['items'],
  b: AccessGroupItemInput[],
): boolean {
  if (a.length !== b.length) return false;
  const sortKey = (item: { deviceId: string; scheduleId: string }) => `${item.deviceId}:${item.scheduleId}`;
  const sortedA = a.map(sortKey).sort();
  const sortedB = b.map(sortKey).sort();
  return sortedA.every((key, index) => key === sortedB[index]);
}

function toAccessGroupListItem(group: AccessGroupWithCount): AccessGroupListItem {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    slot: group.slot,
    itemCount: group.itemCount,
    updatedAt: group.updatedAt.toISOString(),
  };
}

function toAccessGroupDetail(group: AccessGroupWithItems): AccessGroupDetail {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    slot: group.slot,
    items: group.items,
    createdAt: group.createdAt.toISOString(),
    updatedAt: group.updatedAt.toISOString(),
  };
}
