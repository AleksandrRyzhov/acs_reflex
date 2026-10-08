import { Injectable } from '@nestjs/common';
import type { AccessGroupDetailZone, AccessGroupReference, AccessGroupZoneDto } from '@reflex/shared';
import type { AccessGroup } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';
import { effectiveGrantsSql } from './effective-grants.sql';

/** Группа доступа со счётчиками: строки «зона + расписание» и двери, через которые она пускает. */
export interface AccessGroupWithCount extends AccessGroup {
  zoneCount: number;
  doorCount: number;
}

export interface AccessGroupWithZones extends AccessGroup {
  zones: AccessGroupDetailZone[];
}

/** Строка группы как она хранится: выбранные двери, а не те, через которые она пускает. */
export interface StoredAccessGroupZone {
  territoryId: number;
  scheduleId: string;
  allDoors: boolean;
  deviceIds: string[];
}

/**
 * Доступ к таблицам access_groups, access_group_zones, access_group_zone_doors.
 * «Через какие двери пускает группа» — только `effectiveGrantsSql`.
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
      include: { _count: { select: { zones: true } } },
    });
    // Двери — одним запросом на список, а не на каждую группу.
    const doors = await db.$queryRaw<Array<{ access_group_id: string; count: number }>>`
      SELECT g.access_group_id, count(*)::int AS count FROM (${effectiveGrantsSql()}) g GROUP BY g.access_group_id`;
    const doorCounts = new Map(doors.map((row) => [row.access_group_id, row.count]));
    return groups.map(({ _count, ...group }) => ({
      ...group,
      zoneCount: _count.zones,
      doorCount: doorCounts.get(group.id) ?? 0,
    }));
  }

  async findById(db: PrismaLike, id: string): Promise<AccessGroup | null> {
    return db.accessGroup.findUnique({ where: { id } });
  }

  /**
   * Группа со строками по имени зоны. `doors` у «всех дверей» — текущие двери
   * зоны (то, через что группа пускает), у «выбранных» — выбранные.
   */
  async findByIdWithZones(db: PrismaLike, id: string): Promise<AccessGroupWithZones | null> {
    const doorSelect = { select: { id: true, name: true }, orderBy: { name: 'asc' } } as const;
    const group = await db.accessGroup.findUnique({
      where: { id },
      include: {
        zones: {
          orderBy: { territory: { name: 'asc' } },
          include: {
            territory: { select: { name: true, doors: doorSelect } },
            schedule: { select: { name: true } },
            doors: { select: { device: { select: { id: true, name: true } } }, orderBy: { device: { name: 'asc' } } },
          },
        },
      },
    });
    if (!group) return null;
    const { zones, ...rest } = group;
    return {
      ...rest,
      zones: zones.map((zone) => ({
        territoryId: zone.territoryId,
        territoryName: zone.territory.name,
        scheduleId: zone.scheduleId,
        scheduleName: zone.schedule.name,
        allDoors: zone.allDoors,
        doors: (zone.allDoors ? zone.territory.doors : zone.doors.map((door) => door.device)).map((door) => ({
          deviceId: door.id,
          deviceName: door.name,
        })),
      })),
    };
  }

  /** Строки группы как они хранятся — сравнение «ничего не изменилось» при сохранении. */
  async findStoredZones(db: PrismaLike, id: string): Promise<StoredAccessGroupZone[]> {
    const zones = await db.accessGroupZone.findMany({
      where: { accessGroupId: id },
      include: { doors: { select: { deviceId: true } } },
    });
    return zones.map((zone) => ({
      territoryId: zone.territoryId,
      scheduleId: zone.scheduleId,
      allDoors: zone.allDoors,
      deviceIds: zone.doors.map((door) => door.deviceId),
    }));
  }

  /** Справочник формы: нескрытые зоны с текущими дверями, по имени. */
  async findReferenceZones(db: PrismaLike): Promise<AccessGroupReference['territories']> {
    return db.territory.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, doors: { select: { id: true, name: true }, orderBy: { name: 'asc' } } },
    });
  }

  /** Занятые номера групп — для выбора наименьшего свободного при создании. */
  async findUsedSlots(db: PrismaLike): Promise<number[]> {
    const groups = await db.accessGroup.findMany({ select: { slot: true } });
    return groups.map((group) => group.slot);
  }

  async create(db: PrismaLike, data: { name: string; description: string | null; slot: number }): Promise<AccessGroup> {
    return db.accessGroup.create({ data });
  }

  async update(db: PrismaLike, id: string, data: { name: string; description: string | null }): Promise<AccessGroup> {
    return db.accessGroup.update({ where: { id }, data });
  }

  /**
   * Полная замена строк группы: `deleteMany` строк (двери уйдут каскадом),
   * `createMany` строк, `createMany` дверей.
   */
  async replaceZones(db: PrismaLike, id: string, zones: readonly AccessGroupZoneDto[]): Promise<void> {
    await db.accessGroupZone.deleteMany({ where: { accessGroupId: id } });
    if (zones.length === 0) return;
    await db.accessGroupZone.createMany({
      data: zones.map(({ territoryId, scheduleId, allDoors }) => ({ accessGroupId: id, territoryId, scheduleId, allDoors })),
    });
    const doors = zones.flatMap(({ territoryId, deviceIds }) =>
      deviceIds.map((deviceId) => ({ accessGroupId: id, territoryId, deviceId })),
    );
    if (doors.length > 0) await db.accessGroupZoneDoor.createMany({ data: doors });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.accessGroup.delete({ where: { id } });
  }

  /** Нескрытые зоны из переданного набора — проверка ссылок перед сохранением. */
  async findActiveZones(db: PrismaLike, ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const zones = await db.territory.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, name: true },
    });
    return new Map(zones.map((zone) => [zone.id, zone.name]));
  }

  /** Двери из переданного набора с их зоной сейчас — проверка «выбранная дверь стоит в зоне строки». */
  async findDoors(db: PrismaLike, ids: string[]): Promise<Map<string, { name: string; territoryId: number | null }>> {
    if (ids.length === 0) return new Map();
    const devices = await db.device.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, territoryId: true },
    });
    return new Map(devices.map((device) => [device.id, { name: device.name, territoryId: device.territoryId }]));
  }

  /** Существующие расписания из переданного набора — для проверки ссылок перед сохранением. */
  async findExistingScheduleIds(db: PrismaLike, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const schedules = await db.schedule.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return new Set(schedules.map((schedule) => schedule.id));
  }
}
