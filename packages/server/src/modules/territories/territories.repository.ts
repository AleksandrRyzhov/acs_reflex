import { Injectable } from '@nestjs/common';
import type { Territory } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Где используется зона — то, из-за чего её нельзя скрыть (ADR-0025, п. 3). */
export interface TerritoryUsage {
  /** Имена дверей (устройств), стоящих в зоне. */
  devices: string[];
  /** Имена групп доступа с этой зоной. */
  groups: string[];
}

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
  async findAll(db: PrismaLike, deleted: boolean): Promise<Territory[]> {
    return db.territory.findMany({
      where: { deletedAt: deleted ? { not: null } : null },
      orderBy: { name: 'asc' },
    });
  }

  /** Читает и скрытую: карточка и журнал показывают её с пометкой. */
  async findById(db: PrismaLike, id: number): Promise<Territory | null> {
    return db.territory.findUnique({ where: { id } });
  }

  async create(db: PrismaLike, data: { name: string; description: string | null }): Promise<Territory> {
    return db.territory.create({ data });
  }

  async update(db: PrismaLike, id: number, data: { name: string; description: string | null }): Promise<Territory> {
    return db.territory.update({ where: { id }, data });
  }

  /** Скрыть (`Date`) или восстановить (`null`). Физически зона не удаляется. */
  async setDeletedAt(db: PrismaLike, id: number, deletedAt: Date | null): Promise<Territory> {
    return db.territory.update({ where: { id }, data: { deletedAt } });
  }

  /** Двери и группы доступа зоны. Связей пока нет — их заводят шаги 131 и 137. */
  async findUsage(_db: PrismaLike, _id: number): Promise<TerritoryUsage> {
    return { devices: [], groups: [] };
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
