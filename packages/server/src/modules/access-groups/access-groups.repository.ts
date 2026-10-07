import { Injectable } from '@nestjs/common';
import type { AccessGroup } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Группа доступа со счётчиком элементов состава. */
export interface AccessGroupWithCount extends AccessGroup {
  itemCount: number;
}

export interface AccessGroupDetailItemRow {
  deviceId: string;
  deviceName: string;
  scheduleId: string;
  scheduleName: string;
}

export interface AccessGroupWithItems extends AccessGroupWithCount {
  items: AccessGroupDetailItemRow[];
}

export interface AccessGroupItemInput {
  deviceId: string;
  scheduleId: string;
}

/**
 * Доступ к таблицам access_groups/access_group_items.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `docs/PATTERNS.md`.
 */
@Injectable()
export class AccessGroupsRepository {
  async findAll(db: PrismaLike): Promise<AccessGroupWithCount[]> {
    const groups = await db.accessGroup.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { items: true } } },
    });
    return groups.map(toAccessGroupWithCount);
  }

  async findById(db: PrismaLike, id: string): Promise<AccessGroupWithCount | null> {
    const group = await db.accessGroup.findUnique({
      where: { id },
      include: { _count: { select: { items: true } } },
    });
    return group ? toAccessGroupWithCount(group) : null;
  }

  async findByIdWithItems(db: PrismaLike, id: string): Promise<AccessGroupWithItems | null> {
    const group = await db.accessGroup.findUnique({
      where: { id },
      include: {
        _count: { select: { items: true } },
        items: {
          include: { device: { select: { id: true, name: true } }, schedule: { select: { id: true, name: true } } },
          orderBy: { device: { name: 'asc' } },
        },
      },
    });
    if (!group) return null;
    const { items, ...rest } = group;
    return {
      ...toAccessGroupWithCount(rest),
      items: items.map((item) => ({
        deviceId: item.device.id,
        deviceName: item.device.name,
        scheduleId: item.schedule.id,
        scheduleName: item.schedule.name,
      })),
    };
  }

  /** Занятые номера групп — для выбора наименьшего свободного при создании. */
  async findUsedSlots(db: PrismaLike): Promise<number[]> {
    const groups = await db.accessGroup.findMany({ select: { slot: true } });
    return groups.map((group) => group.slot);
  }

  async create(
    db: PrismaLike,
    data: { name: string; description: string | null; slot: number; items: AccessGroupItemInput[] },
  ): Promise<AccessGroup> {
    const group = await db.accessGroup.create({
      data: { name: data.name, description: data.description, slot: data.slot },
    });
    if (data.items.length > 0) {
      await db.accessGroupItem.createMany({
        data: data.items.map((item) => ({ ...item, accessGroupId: group.id })),
      });
    }
    return group;
  }

  /**
   * Полная замена: сначала `update` группы (блокирует строку — второй
   * параллельный PUT ждёт коммита первого), затем `deleteMany` + `createMany`
   * элементов состава. Порядок повторяет замену интервалов расписания (шаг 51).
   */
  async replace(
    db: PrismaLike,
    id: string,
    data: { name: string; description: string | null; items: AccessGroupItemInput[] },
  ): Promise<AccessGroup> {
    const group = await db.accessGroup.update({
      where: { id },
      data: { name: data.name, description: data.description },
    });
    await db.accessGroupItem.deleteMany({ where: { accessGroupId: id } });
    if (data.items.length > 0) {
      await db.accessGroupItem.createMany({
        data: data.items.map((item) => ({ ...item, accessGroupId: id })),
      });
    }
    return group;
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.accessGroup.delete({ where: { id } });
  }

  /** Существующие устройства из переданного набора — для проверки ссылок перед сохранением. */
  async findExistingDeviceIds(db: PrismaLike, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const devices = await db.device.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return new Set(devices.map((device) => device.id));
  }

  /** Существующие расписания из переданного набора — для проверки ссылок перед сохранением. */
  async findExistingScheduleIds(db: PrismaLike, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const schedules = await db.schedule.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return new Set(schedules.map((schedule) => schedule.id));
  }
}

function toAccessGroupWithCount(
  group: AccessGroup & { _count: { items: number } },
): AccessGroupWithCount {
  const { _count, ...rest } = group;
  return { ...rest, itemCount: _count.items };
}
