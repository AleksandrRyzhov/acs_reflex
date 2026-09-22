/**
 * Сборка дерева подразделений из плоского списка — чистые функции без
 * побочных эффектов. Источник данных для дерева один: `GET /departments`
 * (шаг 47) плюс `childCount` (шаг 48). Отдельного вложенного эндпоинта нет —
 * дерево, Select с отступами и хлебные крошки собираются здесь из одного
 * и того же списка.
 */

/** Минимальный набор полей, нужный для сборки дерева. */
export interface DepartmentTreeInput {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
}

export interface DepartmentNode<T extends DepartmentTreeInput> {
  item: T;
  children: DepartmentNode<T>[];
}

function compareSiblings(a: DepartmentTreeInput, b: DepartmentTreeInput): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.name.localeCompare(b.name, 'ru');
}

/**
 * Строит дерево из плоского списка.
 *
 * Узел, чей `parentId` не найден среди `items` (родителя удалили, а список
 * ещё не обновился — гонка между SSE-инвалидацией и приходом ответа),
 * становится корнем, а не пропадает: пользователь видит подразделение
 * там же, где оно было, а не теряет его из вида.
 */
export function buildDepartmentTree<T extends DepartmentTreeInput>(items: readonly T[]): DepartmentNode<T>[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const childrenByParent = new Map<string | null, T[]>();

  for (const item of items) {
    const parentKey = item.parentId !== null && byId.has(item.parentId) ? item.parentId : null;
    const siblings = childrenByParent.get(parentKey);
    if (siblings) siblings.push(item);
    else childrenByParent.set(parentKey, [item]);
  }

  function buildChildren(parentId: string | null): DepartmentNode<T>[] {
    const siblings = childrenByParent.get(parentId);
    if (!siblings) return [];
    return [...siblings]
      .sort(compareSiblings)
      .map((item) => ({ item, children: buildChildren(item.id) }));
  }

  return buildChildren(null);
}

/** Обход дерева в глубину — для Select с отступами по уровню. */
export function flattenDepartmentTree<T extends DepartmentTreeInput>(
  roots: readonly DepartmentNode<T>[],
): Array<{ item: T; level: number }> {
  const result: Array<{ item: T; level: number }> = [];

  function visit(nodes: readonly DepartmentNode<T>[], level: number): void {
    for (const node of nodes) {
      result.push({ item: node.item, level });
      visit(node.children, level + 1);
    }
  }

  visit(roots, 0);
  return result;
}

/** Имена от корня до узла включительно — для хлебных крошек. Узел без родителя в списке — сам себе корень. */
export function departmentPathNames(items: readonly DepartmentTreeInput[], id: string): string[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const names: string[] = [];
  const visited = new Set<string>();

  let current = byId.get(id);
  while (current) {
    if (visited.has(current.id)) break; // защита от цикла в повреждённых данных
    visited.add(current.id);
    names.unshift(current.name);
    current = current.parentId !== null ? byId.get(current.parentId) : undefined;
  }

  return names;
}
