import { expect } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { depthFromPath, descendantsPathPrefix } from './department-path';
import { DepartmentsRepository } from './departments.repository';

/**
 * Проверяет согласованность денормализованных `path`/`depth` со структурой,
 * заданной `parentId` — источником истины. Используется только тестами;
 * на шаге 49 будет вызываться после каждого перемещения узла.
 */
export async function assertTreeConsistent(prisma: PrismaClient): Promise<void> {
  const repository = new DepartmentsRepository();
  const departments = await prisma.department.findMany();
  const byId = new Map(departments.map((department) => [department.id, department]));

  for (const department of departments) {
    const ancestorIds = await repository.findAncestorIds(prisma, department.id);
    // findAncestorIds отдаёт предков без гарантированного порядка от родителя
    // к корню, поэтому путь строится восхождением по parentId, а CTE-набор
    // используется только для сверки состава и для проверки самопредка.
    expect(ancestorIds).not.toContain(department.id);

    const chain: string[] = [];
    let current = byId.get(department.parentId ?? '');
    while (current) {
      chain.unshift(current.id);
      expect(chain.filter((id) => id === current!.id)).toHaveLength(1); // узел не предок себе
      current = byId.get(current.parentId ?? '');
    }

    expect(new Set(ancestorIds)).toEqual(new Set(chain));

    const expectedPath = chain.length > 0 ? chain.join('/') : '';
    expect(department.path).toBe(expectedPath);
    expect(department.depth).toBe(depthFromPath(expectedPath));

    // descendantsPathPrefix даёт путь потомков этого узла — проверяем, что
    // формула согласована с path, посчитанным восхождением выше.
    expect(descendantsPathPrefix(department)).toBe(
      expectedPath ? `${expectedPath}/${department.id}` : department.id,
    );
  }
}
