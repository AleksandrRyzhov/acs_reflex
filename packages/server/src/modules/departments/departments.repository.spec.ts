import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { DepartmentsRepository } from './departments.repository';

/**
 * Интеграционные тесты CTE: реальная БД, никакого мокирования Prisma —
 * проверяются рекурсивные запросы и их устойчивость к повреждённым данным.
 */
describe('DepartmentsRepository — дерево', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  const repository = new DepartmentsRepository();

  beforeAll(async () => {
    database = await createIsolatedPrisma('departments-repository');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.event.deleteMany();
    await prisma.department.deleteMany();
  });

  /** Три уровня: root -> child -> grandchild, плюс отдельный лист leaf под root. */
  async function seedThreeLevels() {
    const root = await prisma.department.create({ data: { name: `Корень-${Date.now()}`, path: '', depth: 0 } });
    const child = await prisma.department.create({
      data: { name: `Ребёнок-${Date.now()}`, parentId: root.id, path: root.id, depth: 1 },
    });
    const grandchild = await prisma.department.create({
      data: { name: `Внук-${Date.now()}`, parentId: child.id, path: `${root.id}/${child.id}`, depth: 2 },
    });
    const leaf = await prisma.department.create({
      data: { name: `Лист-${Date.now()}`, parentId: root.id, path: root.id, depth: 1 },
    });
    return { root, child, grandchild, leaf };
  }

  it('findSubtreeIds: поддерево корня — все узлы дерева', async () => {
    const { root, child, grandchild, leaf } = await seedThreeLevels();

    const ids = await repository.findSubtreeIds(prisma, root.id);

    expect(new Set(ids)).toEqual(new Set([root.id, child.id, grandchild.id, leaf.id]));
  });

  it('findSubtreeIds: поддерево листа — только сам лист', async () => {
    const { grandchild } = await seedThreeLevels();

    const ids = await repository.findSubtreeIds(prisma, grandchild.id);

    expect(ids).toEqual([grandchild.id]);
  });

  it('findAncestorIds: предки внука — ребёнок и корень, без самого узла', async () => {
    const { root, child, grandchild } = await seedThreeLevels();

    const ids = await repository.findAncestorIds(prisma, grandchild.id);

    expect(new Set(ids)).toEqual(new Set([child.id, root.id]));
    expect(ids).not.toContain(grandchild.id);
  });

  it('findAncestorIds: у корня — пустой список', async () => {
    const { root } = await seedThreeLevels();

    const ids = await repository.findAncestorIds(prisma, root.id);

    expect(ids).toEqual([]);
  });

  it('findSubtreeIdsMany: пересекающиеся корни — без дублей', async () => {
    const { root, child, grandchild, leaf } = await seedThreeLevels();

    const ids = await repository.findSubtreeIdsMany(prisma, [root.id, child.id]);

    expect(ids).toHaveLength(4);
    expect(new Set(ids)).toEqual(new Set([root.id, child.id, grandchild.id, leaf.id]));
  });

  it('findSubtreeIdsMany: пустой массив — [] без запроса к БД', async () => {
    const ids = await repository.findSubtreeIdsMany(prisma, []);

    expect(ids).toEqual([]);
  });

  it('CTE не зацикливается на повреждённом дереве (искусственный цикл A -> B -> A)', async () => {
    const a = await prisma.department.create({ data: { name: `A-${Date.now()}`, path: '', depth: 0 } });
    const b = await prisma.department.create({
      data: { name: `B-${Date.now()}`, parentId: a.id, path: a.id, depth: 1 },
    });
    // Обход сервиса и CHECK-ограничения: сырой UPDATE напрямую заводит цикл,
    // который в нормальном режиме создать нельзя. CHECK в БД ловит только
    // прямое самородительство (A -> A), а не цикл через посредника.
    await prisma.$executeRaw`UPDATE departments SET parent_id = ${b.id}::uuid WHERE id = ${a.id}::uuid`;

    const subtree = await repository.findSubtreeIds(prisma, a.id);
    const ancestors = await repository.findAncestorIds(prisma, a.id);

    expect(new Set(subtree)).toEqual(new Set([a.id, b.id]));
    expect(new Set(ancestors)).toEqual(new Set([a.id, b.id]));
  });

  it('childCount: верен у корня, промежуточного узла и листа', async () => {
    const { root, child, grandchild, leaf } = await seedThreeLevels();

    const counts = await repository.countChildrenByParent(prisma);

    expect(counts.get(root.id)).toBe(2); // child + leaf
    expect(counts.get(child.id)).toBe(1); // grandchild
    expect(counts.get(grandchild.id)).toBeUndefined();
    expect(counts.get(leaf.id)).toBeUndefined();
  });
});
