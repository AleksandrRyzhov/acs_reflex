import type { DepartmentNode, DepartmentTreeInput } from '@reflex/shared';

/** Число сотрудников по узлу дерева подразделений: прямо в нём и во всём поддереве (шаг 60). */
export interface PersonaCount {
  direct: number;
  subtree: number;
}

/**
 * Суммирует число сотрудников по поддереву на клиенте — сервер отдаёт
 * только прямые счётчики по подразделению (`GET /personas/department-counts`,
 * шаг 58), а само дерево уже собрано на клиенте `buildDepartmentTree`.
 */
export function sumPersonaCounts<T extends DepartmentTreeInput>(
  tree: readonly DepartmentNode<T>[],
  directCounts: Record<string, number>,
  out: Map<string, PersonaCount> = new Map(),
): Map<string, PersonaCount> {
  for (const node of tree) {
    const direct = directCounts[node.item.id] ?? 0;
    sumPersonaCounts(node.children, directCounts, out);
    const childrenSubtree = node.children.reduce(
      (sum, child) => sum + (out.get(child.item.id)?.subtree ?? 0),
      0,
    );
    out.set(node.item.id, { direct, subtree: direct + childrenSubtree });
  }
  return out;
}
