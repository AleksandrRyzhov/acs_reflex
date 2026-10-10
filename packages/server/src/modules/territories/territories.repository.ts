import { Injectable } from '@nestjs/common';
import type { Territory } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Зона со счётчиком дверей, где она — зона двери (вторая сторона не считается). */
export interface TerritoryWithDoorCount extends Territory {
  doorCount: number;
}

/** Где используется зона — то, из-за чего её нельзя скрыть (ADR-0025, п. 3). */
export interface TerritoryUsage {
  /** Имена дверей (устройств), у которых зона — зона двери или вторая сторона. */
  devices: string[];
  /** Имена групп доступа с этой зоной. */
  groups: string[];
}

/** Зона размещения в строке двери: скрытая тоже — дверь ссылается на неё. */
export interface LayoutZone {
  id: number;
  name: string;
  deletedAt: Date | null;
}

/** Дверь экрана «Территории» (шаг 132): устройство с зонами размещения. */
export interface LayoutDoorRow {
  id: string;
  name: string;
  terminalDirection: string | null;
  buttonDirection: string | null;
  territory: LayoutZone | null;
  outerTerritory: LayoutZone | null;
}

const LAYOUT_ZONE_SELECT = { select: { id: true, name: true, deletedAt: true } } as const;

/** Счётчик дверей — одним запросом с зоной (шаг 131). */
const DOOR_COUNT_INCLUDE = { _count: { select: { doors: true } } } as const;

/**
 * Доступ к таблице territories.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `docs/PATTERNS.md`.
 */
@Injectable()
export class TerritoriesRepository {
  /** Нескрытые (`deleted = false`) или только скрытые — по имени. */
  async findAll(db: PrismaLike, deleted: boolean): Promise<TerritoryWithDoorCount[]> {
    const territories = await db.territory.findMany({
      where: { deletedAt: deleted ? { not: null } : null },
      orderBy: { name: 'asc' },
      include: DOOR_COUNT_INCLUDE,
    });
    return territories.map(toWithDoorCount);
  }

  /** Читает и скрытую: карточка и журнал показывают её с пометкой. */
  async findById(db: PrismaLike, id: number): Promise<TerritoryWithDoorCount | null> {
    const territory = await db.territory.findUnique({ where: { id }, include: DOOR_COUNT_INCLUDE });
    return territory ? toWithDoorCount(territory) : null;
  }

  async create(db: PrismaLike, data: { name: string; description: string | null }): Promise<TerritoryWithDoorCount> {
    return toWithDoorCount(await db.territory.create({ data, include: DOOR_COUNT_INCLUDE }));
  }

  async update(
    db: PrismaLike,
    id: number,
    data: { name: string; description: string | null },
  ): Promise<TerritoryWithDoorCount> {
    return toWithDoorCount(await db.territory.update({ where: { id }, data, include: DOOR_COUNT_INCLUDE }));
  }

  /** Скрыть (`Date`) или восстановить (`null`). Физически зона не удаляется. */
  async setDeletedAt(db: PrismaLike, id: number, deletedAt: Date | null): Promise<TerritoryWithDoorCount> {
    return toWithDoorCount(
      await db.territory.update({ where: { id }, data: { deletedAt }, include: DOOR_COUNT_INCLUDE }),
    );
  }

  /**
   * Двери и группы доступа зоны. Дверь — устройство, у которого зона — зона
   * двери или вторая сторона: скрыв любую из них, дверь осталась бы размещённой
   * в скрытой зоне. Группа — со строкой этой зоны (шаг 137): скрытая зона
   * в группе пускала бы через двери, которые в неё уже не поставить.
   */
  async findUsage(db: PrismaLike, id: number): Promise<TerritoryUsage> {
    // Последовательно: вызывается из транзакции, а параллельные запросы по
    // одному соединению pg ставит в очередь и с pg@9 запрещает.
    const doors = await db.device.findMany({
      where: { OR: [{ territoryId: id }, { outerTerritoryId: id }] },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    const groups = await db.accessGroup.findMany({
      where: { zones: { some: { territoryId: id } } },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return { devices: doors.map((door) => door.name), groups: groups.map((group) => group.name) };
  }

  /**
   * Все устройства с размещением, по имени — экран «Территории» (шаг 132).
   * Зоны размещения — в том же запросе, не N+1.
   */
  async findLayoutDoors(db: PrismaLike): Promise<LayoutDoorRow[]> {
    return db.device.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        terminalDirection: true,
        buttonDirection: true,
        territory: LAYOUT_ZONE_SELECT,
        outerTerritory: LAYOUT_ZONE_SELECT,
      },
    });
  }

  /**
   * Имена зон по номерам, включая скрытые, — одним запросом на страницу журнала
   * (ADR-0025, п. 8). Номера, которых нет в таблице, в ответ не попадают.
   */
  async findNamesByIdsIncludingDeleted(
    db: PrismaLike,
    ids: number[],
  ): Promise<Map<number, { name: string; deleted: boolean }>> {
    const names = new Map<number, { name: string; deleted: boolean }>();
    if (ids.length === 0) return names;

    const rows = await db.territory.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true, deletedAt: true },
    });
    for (const row of rows) names.set(row.id, { name: row.name, deleted: row.deletedAt !== null });
    return names;
  }
}

function toWithDoorCount(territory: Territory & { _count: { doors: number } }): TerritoryWithDoorCount {
  const { _count, ...rest } = territory;
  return { ...rest, doorCount: _count.doors };
}
