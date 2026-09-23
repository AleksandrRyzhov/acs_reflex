import type { DepartmentItem, MoveDepartmentDto } from '@reflex/shared';
import type { DropPlacement } from './DepartmentTreeNode';

/**
 * `{parentId, index}` для `POST /departments/:id/move` из места броска.
 *
 * Сервер считает `index` в списке соседей БЕЗ перемещаемого узла
 * (`DepartmentsRepository.findSiblings` исключает его через `NOT: { id }`,
 * см. `departments.service.ts`). Поэтому если перетаскиваемый узел уже
 * стоит среди тех же соседей выше цели, его позицию нужно вычесть из
 * индекса на клиенте — иначе после изъятия узла из списка все позиции
 * после него сдвинутся на единицу, и «после третьего» превратится
 * в «после четвёртого» (см. «Примечание» к шагу 50).
 */
export function resolveMoveTarget(
  items: readonly DepartmentItem[],
  dragId: string,
  targetId: string,
  placement: DropPlacement,
): MoveDepartmentDto {
  const byId = new Map(items.map((item) => [item.id, item]));
  const target = byId.get(targetId);
  if (!target) throw new Error(`Drop target ${targetId} not found`);

  if (placement === 'inside') {
    const childCount = items.filter((item) => item.parentId === target.id).length;
    return { parentId: target.id, index: childCount };
  }

  const siblings = items
    .filter((item) => item.parentId === target.parentId && item.id !== dragId)
    .sort((a, b) => (a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.name.localeCompare(b.name, 'ru')));

  const targetPosition = siblings.findIndex((item) => item.id === targetId);
  const index = placement === 'before' ? targetPosition : targetPosition + 1;

  return { parentId: target.parentId, index };
}

/**
 * Можно ли бросить узел `dragId` на узел `targetId` — нельзя на самого себя
 * и на любого потомка в своём поддереве (сервер такое отклонит как
 * `department.moveCycle`, но лучше показать курсор «нельзя» сразу).
 */
export function canDropOnTarget(
  items: readonly DepartmentItem[],
  dragId: string,
  targetId: string,
): boolean {
  if (dragId === targetId) return false;

  let current: string | undefined = targetId;
  const visited = new Set<string>();
  const byId = new Map(items.map((item) => [item.id, item]));

  while (current) {
    if (current === dragId) return false;
    if (visited.has(current)) break;
    visited.add(current);
    current = byId.get(current)?.parentId ?? undefined;
  }

  return true;
}
