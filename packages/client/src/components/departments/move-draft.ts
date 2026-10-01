import type { DepartmentItem, MoveDepartmentDto } from '@reflex/shared';
import { canDropOnTarget, resolveMoveTarget } from './drop-target';
import type { DropPlacement } from './DepartmentTreeNode';

/**
 * Черновик перестройки дерева (массовое редактирование подразделений).
 *
 * Оператор двигает узлы локально, а на «Сохранить» клиент по очереди
 * повторяет записанные шаги обычным `POST /departments/:id/move`. Чтобы
 * каждый шаг лёг на сервере туда же, куда его видел оператор, локальное
 * применение повторяет серверное (`DepartmentsService.move`):
 *
 *  - соседи нового родителя — БЕЗ перемещаемого узла, по `sortOrder`, затем по имени;
 *  - узел вставляется на `index`, соседи нового родителя перенумеровываются 0..n-1;
 *  - у прежних соседей `sortOrder` не трогается — порядок между ними сохраняется и так.
 */

/** Один шаг черновика: что сдвинули и куда — ровно тело запроса `move`. */
export interface DraftMove extends MoveDepartmentDto {
  id: string;
}

/** Почему узел нельзя бросить сюда: в самого себя / потомка или к тёзке. */
export type MoveRefusal = 'cycle' | 'nameTaken';

function compareSiblings(a: DepartmentItem, b: DepartmentItem): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.name.localeCompare(b.name, 'ru');
}

/** Дети узла (`null` — верхний уровень) в порядке показа. */
export function childrenOf(items: readonly DepartmentItem[], parentId: string | null): DepartmentItem[] {
  return items.filter((item) => item.parentId === parentId).sort(compareSiblings);
}

/** Применяет шаг к черновику, не меняя исходный массив. */
export function applyMove(items: readonly DepartmentItem[], move: DraftMove): DepartmentItem[] {
  const node = items.find((item) => item.id === move.id);
  if (!node) return [...items];

  const siblings = childrenOf(items, move.parentId).filter((item) => item.id !== move.id);
  const index = Math.max(0, Math.min(move.index, siblings.length));
  const order = [...siblings.slice(0, index).map((item) => item.id), move.id, ...siblings.slice(index).map((item) => item.id)];
  const sortOrderById = new Map(order.map((id, position) => [id, position]));

  const oldParentId = node.parentId;
  const parentChanged = oldParentId !== move.parentId;

  return items.map((item) => {
    let next = item;
    const sortOrder = sortOrderById.get(item.id);
    if (sortOrder !== undefined && sortOrder !== item.sortOrder) next = { ...next, sortOrder };
    if (item.id === move.id && parentChanged) next = { ...next, parentId: move.parentId };
    if (parentChanged && item.id === oldParentId) next = { ...next, childCount: next.childCount - 1 };
    if (parentChanged && item.id === move.parentId) next = { ...next, childCount: next.childCount + 1 };
    return next;
  });
}

/** Применяет шаги по порядку. */
export function applyMoves(items: readonly DepartmentItem[], moves: readonly DraftMove[]): DepartmentItem[] {
  return moves.reduce<DepartmentItem[]>((draft, move) => applyMove(draft, move), [...items]);
}

/** Куда ляжет узел при броске на `targetId` с данным `placement`. */
export function moveForDrop(
  items: readonly DepartmentItem[],
  dragId: string,
  targetId: string,
  placement: DropPlacement,
): DraftMove {
  return { id: dragId, ...resolveMoveTarget(items, dragId, targetId, placement) };
}

/**
 * Проверка шага до броска — те же отказы, что дал бы сервер
 * (`department.moveCycle`, `department.nameTaken`), но без запроса.
 */
export function refuseMove(items: readonly DepartmentItem[], move: DraftMove): MoveRefusal | null {
  const node = items.find((item) => item.id === move.id);
  if (!node) return null;
  if (move.parentId !== null && !canDropOnTarget(items, move.id, move.parentId)) return 'cycle';
  const taken = items.some(
    (item) => item.parentId === move.parentId && item.id !== move.id && item.name === node.name,
  );
  return taken ? 'nameTaken' : null;
}

/** Шаг ничего не меняет: узел остаётся у того же родителя на той же позиции. */
export function isNoopMove(items: readonly DepartmentItem[], move: DraftMove): boolean {
  const node = items.find((item) => item.id === move.id);
  if (!node || node.parentId !== move.parentId) return false;
  const position = childrenOf(items, move.parentId).findIndex((item) => item.id === move.id);
  return position === move.index;
}

export type KeyboardDirection = 'up' | 'down' | 'indent' | 'outdent';

/**
 * Перемещение с клавиатуры — для тех, кто не может или не хочет тащить мышью:
 *  - up / down — на позицию выше / ниже среди соседей;
 *  - indent — последним ребёнком соседа сверху;
 *  - outdent — на уровень родителя, сразу после него.
 * `null` — двигать некуда (первый среди соседей, уже на верхнем уровне и т. п.).
 */
export function keyboardMove(
  items: readonly DepartmentItem[],
  id: string,
  direction: KeyboardDirection,
): DraftMove | null {
  const node = items.find((item) => item.id === id);
  if (!node) return null;
  const siblings = childrenOf(items, node.parentId);
  const position = siblings.findIndex((item) => item.id === id);

  switch (direction) {
    case 'up':
      return position > 0 ? { id, parentId: node.parentId, index: position - 1 } : null;
    case 'down':
      return position < siblings.length - 1 ? { id, parentId: node.parentId, index: position + 1 } : null;
    case 'indent': {
      const newParent = siblings[position - 1];
      if (!newParent) return null;
      return { id, parentId: newParent.id, index: childrenOf(items, newParent.id).length };
    }
    case 'outdent': {
      if (node.parentId === null) return null;
      const parent = items.find((item) => item.id === node.parentId);
      if (!parent) return null;
      const parentPosition = childrenOf(items, parent.parentId).findIndex((item) => item.id === parent.id);
      return { id, parentId: parent.parentId, index: parentPosition + 1 };
    }
  }
}

/**
 * Отпечаток структуры: меняется, если кто-то другой переименовал, добавил,
 * удалил или переставил подразделение, пока оператор правит черновик.
 */
export function structureSignature(items: readonly DepartmentItem[]): string {
  return [...items]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((item) => `${item.id}:${item.parentId ?? ''}:${item.sortOrder}:${item.name}`)
    .join('|');
}

/**
 * Узлы, которые оператор сдвинул и которые в итоге стоят не там, где были:
 * другой родитель или другая позиция среди соседей. Соседи, сдвинувшиеся
 * «за компанию», не подсвечиваются — их никто не трогал.
 */
export function changedIds(
  base: readonly DepartmentItem[],
  draft: readonly DepartmentItem[],
  moves: readonly DraftMove[],
): Set<string> {
  const position = (items: readonly DepartmentItem[], item: DepartmentItem) =>
    childrenOf(items, item.parentId).findIndex((sibling) => sibling.id === item.id);
  const changed = new Set<string>();
  for (const id of new Set(moves.map((move) => move.id))) {
    const original = base.find((item) => item.id === id);
    const current = draft.find((item) => item.id === id);
    if (!original || !current) continue;
    if (original.parentId !== current.parentId || position(base, original) !== position(draft, current)) {
      changed.add(id);
    }
  }
  return changed;
}
