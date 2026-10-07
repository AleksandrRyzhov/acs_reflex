import { Injectable } from '@nestjs/common';
import type { Department } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/**
 * Доступ к таблице departments.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции задаёт вызывающий сервис — см. «Транзакции и аудит»
 * в `docs/PATTERNS.md`. Понадобится персонам (шаги 58, 63).
 */
@Injectable()
export class DepartmentsRepository {
  /** Плоский список всех узлов дерева, отсортированный для сборки дерева на клиенте. */
  async findAll(db: PrismaLike): Promise<Department[]> {
    return db.department.findMany({
      orderBy: [{ depth: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  /** Names by id — the journal of passages (step 103); an id that is gone is absent. */
  async findNamesByIds(db: PrismaLike, ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.department.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(rows.map((row) => [row.id, row.name]));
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

  /**
   * id узла и всех его потомков — рекурсивный CTE, источник истины `parentId`.
   *
   * `UNION`, а не `UNION ALL`: если дерево повреждено и содержит цикл
   * `A → B → A` (CHECK в БД ловит только прямое самородительство `A → A`),
   * `UNION ALL` уйдёт в бесконечную рекурсию и повесит запрос. `UNION`
   * отбрасывает повторные строки, и рекурсия обязана завершиться —
   * узлов в базе конечное число.
   */
  async findSubtreeIds(db: PrismaLike, rootId: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE subtree AS (
        SELECT id, parent_id FROM departments WHERE id = ${rootId}::uuid
        UNION
        SELECT d.id, d.parent_id FROM departments d JOIN subtree s ON d.parent_id = s.id
      )
      SELECT id FROM subtree
    `;
    return rows.map((row) => row.id);
  }

  /** То же для нескольких корней сразу, без дублей (фильтры «включая вложенные», шаг 63). */
  async findSubtreeIdsMany(db: PrismaLike, rootIds: readonly string[]): Promise<string[]> {
    if (rootIds.length === 0) return [];

    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE subtree AS (
        SELECT id, parent_id FROM departments WHERE id = ANY(${rootIds}::uuid[])
        UNION
        SELECT d.id, d.parent_id FROM departments d JOIN subtree s ON d.parent_id = s.id
      )
      SELECT DISTINCT id FROM subtree
    `;
    return rows.map((row) => row.id);
  }

  /** id предков от родителя до корня, без самого узла. Тот же приём UNION против циклов. */
  async findAncestorIds(db: PrismaLike, id: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE ancestors AS (
        SELECT parent_id AS id FROM departments WHERE id = ${id}::uuid
        UNION
        SELECT d.parent_id AS id FROM departments d JOIN ancestors a ON d.id = a.id
      )
      SELECT id FROM ancestors WHERE id IS NOT NULL
    `;
    return rows.map((row) => row.id);
  }

  /** Соседи узла (без него самого), отсортированные так же, как при сборке дерева. */
  async findSiblings(db: PrismaLike, parentId: string | null, excludeId: string): Promise<Department[]> {
    return db.department.findMany({
      where: { parentId, NOT: { id: excludeId } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  /** Перемещение узла к новому родителю: parentId, path, depth и sortOrder за один update. */
  async moveNode(
    db: PrismaLike,
    id: string,
    data: { parentId: string | null; path: string; depth: number; sortOrder: number },
  ): Promise<Department> {
    return db.department.update({ where: { id }, data });
  }

  /** Позиция узла среди соседей без смены родителя. */
  async updateSortOrder(db: PrismaLike, id: string, sortOrder: number): Promise<void> {
    await db.department.update({ where: { id }, data: { sortOrder } });
  }

  /**
   * Пересчитывает path/depth всего поддерева одним UPDATE, заменяя префикс
   * пути у самого узла (уже перемещённого) и у всех его потомков.
   *
   * `%`/`_` — спецсимволы LIKE, но в UUID они не встречаются, поэтому
   * `oldPrefix` можно подставлять в LIKE без экранирования.
   */
  async reparentSubtree(db: PrismaLike, oldPrefix: string, newPrefix: string, depthDelta: number): Promise<void> {
    await db.$executeRaw`
      UPDATE departments
      SET path  = ${newPrefix}::text || substring(path FROM ${oldPrefix.length + 1}::int),
          depth = depth + ${depthDelta}::int
      WHERE path = ${oldPrefix} OR path LIKE ${oldPrefix + '/%'}
    `;
  }

  /** childCount для всех узлов одним запросом — не по одному на узел. */
  async countChildrenByParent(db: PrismaLike): Promise<Map<string, number>> {
    const rows = await db.department.groupBy({
      by: ['parentId'],
      _count: { _all: true },
    });

    const counts = new Map<string, number>();
    for (const row of rows) {
      if (row.parentId !== null) counts.set(row.parentId, row._count._all);
    }
    return counts;
  }
}
