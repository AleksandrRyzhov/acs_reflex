import { Injectable } from '@nestjs/common';
import type { Department } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/**
 * Доступ к таблице departments.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `_PATTERNS.md`. Понадобится персонам (шаги 58, 63).
 */
@Injectable()
export class DepartmentsRepository {
  /** Плоский список всех узлов дерева, отсортированный для сборки дерева на клиенте. */
  async findAll(db: PrismaLike): Promise<Department[]> {
    return db.department.findMany({
      orderBy: [{ depth: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async findById(db: PrismaLike, id: string): Promise<Department | null> {
    return db.department.findUnique({ where: { id } });
  }

  async countChildren(db: PrismaLike, parentId: string): Promise<number> {
    return db.department.count({ where: { parentId } });
  }

  /** Максимальный sortOrder среди узлов одного уровня — для нового узла в конец списка. */
  async maxSortOrder(db: PrismaLike, parentId: string | null): Promise<number> {
    const result = await db.department.aggregate({
      where: { parentId },
      _max: { sortOrder: true },
    });
    return result._max.sortOrder ?? -1;
  }

  async create(
    db: PrismaLike,
    data: { name: string; parentId: string | null; path: string; depth: number; sortOrder: number },
  ): Promise<Department> {
    return db.department.create({ data });
  }

  async rename(db: PrismaLike, id: string, name: string): Promise<Department> {
    return db.department.update({ where: { id }, data: { name } });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.department.delete({ where: { id } });
  }
}
