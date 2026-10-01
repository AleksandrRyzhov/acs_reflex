import { describe, expect, test } from 'bun:test';
import type { DepartmentItem } from '@reflex/shared';
import { applyMove, applyMoves, changedIds, childrenOf, isNoopMove, keyboardMove, moveForDrop, refuseMove, structureSignature } from './move-draft';

function dept(id: string, parentId: string | null, sortOrder: number, name = id): DepartmentItem {
  return { id, name, parentId, sortOrder, path: '', depth: 0, childCount: 0, createdAt: '', updatedAt: '' };
}

/**
 *   A        B
 *   ├ A1     └ B1
 *   ├ A2
 *   └ A3
 */
const ITEMS: DepartmentItem[] = [
  dept('A', null, 0),
  dept('B', null, 1),
  dept('A1', 'A', 0),
  dept('A2', 'A', 1),
  dept('A3', 'A', 2),
  dept('B1', 'B', 0),
];

const ids = (items: DepartmentItem[], parentId: string | null) => childrenOf(items, parentId).map((item) => item.id);

describe('applyMove — как DepartmentsService.move', () => {
  test('перестановка среди соседей: индекс считается без самого узла', () => {
    // «после A3» для A1: соседи без A1 — [A2, A3], индекс 2.
    const move = moveForDrop(ITEMS, 'A1', 'A3', 'after');
    expect(move).toEqual({ id: 'A1', parentId: 'A', index: 2 });
    expect(ids(applyMove(ITEMS, move), 'A')).toEqual(['A2', 'A3', 'A1']);
  });

  test('перенос внутрь другого узла ставит последним ребёнком', () => {
    const draft = applyMove(ITEMS, moveForDrop(ITEMS, 'A2', 'B', 'inside'));
    expect(ids(draft, 'B')).toEqual(['B1', 'A2']);
    expect(ids(draft, 'A')).toEqual(['A1', 'A3']);
  });

  test('счётчики детей у старого и нового родителя', () => {
    const items = ITEMS.map((item) => ({ ...item, childCount: childrenOf(ITEMS, item.id).length }));
    const draft = applyMove(items, { id: 'A2', parentId: 'B', index: 0 });
    expect(draft.find((item) => item.id === 'A')!.childCount).toBe(2);
    expect(draft.find((item) => item.id === 'B')!.childCount).toBe(2);
  });

  test('перенос на верхний уровень', () => {
    const draft = applyMove(ITEMS, moveForDrop(ITEMS, 'B1', 'A', 'before'));
    expect(ids(draft, null)).toEqual(['B1', 'A', 'B']);
  });

  test('шаги по очереди дают то же, что увидел оператор', () => {
    const first = moveForDrop(ITEMS, 'A3', 'A1', 'before');
    const afterFirst = applyMove(ITEMS, first);
    const second = moveForDrop(afterFirst, 'A1', 'B1', 'inside');
    const final = applyMoves(ITEMS, [first, second]);
    expect(ids(final, 'A')).toEqual(['A3', 'A2']);
    expect(ids(final, 'B1')).toEqual(['A1']);
  });

  test('исходный массив не меняется', () => {
    const snapshot = structureSignature(ITEMS);
    applyMove(ITEMS, { id: 'A1', parentId: 'B', index: 0 });
    expect(structureSignature(ITEMS)).toBe(snapshot);
  });
});

describe('refuseMove — отказы до запроса', () => {
  test('нельзя вложить узел в самого себя или в потомка', () => {
    expect(refuseMove(ITEMS, { id: 'A', parentId: 'A', index: 0 })).toBe('cycle');
    expect(refuseMove(ITEMS, { id: 'A', parentId: 'A1', index: 0 })).toBe('cycle');
  });

  test('нельзя к соседу с тем же названием', () => {
    const items = [...ITEMS, dept('X', 'B', 1, 'A1')];
    expect(refuseMove(items, { id: 'A1', parentId: 'B', index: 0 })).toBe('nameTaken');
  });

  test('обычный перенос разрешён', () => {
    expect(refuseMove(ITEMS, { id: 'A1', parentId: 'B', index: 0 })).toBeNull();
  });
});

describe('keyboardMove', () => {
  test('вверх и вниз среди соседей, на краях — некуда', () => {
    expect(keyboardMove(ITEMS, 'A2', 'up')).toEqual({ id: 'A2', parentId: 'A', index: 0 });
    expect(keyboardMove(ITEMS, 'A2', 'down')).toEqual({ id: 'A2', parentId: 'A', index: 2 });
    expect(keyboardMove(ITEMS, 'A1', 'up')).toBeNull();
    expect(keyboardMove(ITEMS, 'A3', 'down')).toBeNull();
  });

  test('вложить — последним ребёнком соседа сверху', () => {
    const move = keyboardMove(ITEMS, 'A3', 'indent')!;
    expect(move).toEqual({ id: 'A3', parentId: 'A2', index: 0 });
    expect(keyboardMove(ITEMS, 'A1', 'indent')).toBeNull();
  });

  test('вынести — сразу после родителя', () => {
    const draft = applyMove(ITEMS, keyboardMove(ITEMS, 'A2', 'outdent')!);
    expect(ids(draft, null)).toEqual(['A', 'A2', 'B']);
    expect(keyboardMove(ITEMS, 'A', 'outdent')).toBeNull();
  });
});

describe('isNoopMove и changedIds', () => {
  test('бросок на своё же место — пустой шаг', () => {
    expect(isNoopMove(ITEMS, moveForDrop(ITEMS, 'A2', 'A1', 'after'))).toBe(true);
    expect(isNoopMove(ITEMS, moveForDrop(ITEMS, 'A2', 'A3', 'after'))).toBe(false);
  });

  test('подсвечивается только сдвинутый узел, а не соседи', () => {
    const moves = [moveForDrop(ITEMS, 'A1', 'A3', 'after')];
    expect([...changedIds(ITEMS, applyMoves(ITEMS, moves), moves)]).toEqual(['A1']);
  });

  test('узел, возвращённый на место, не подсвечивается', () => {
    const there = { id: 'A1', parentId: 'B', index: 0 };
    const back = { id: 'A1', parentId: 'A', index: 0 };
    const moves = [there, back];
    expect(changedIds(ITEMS, applyMoves(ITEMS, moves), moves).size).toBe(0);
  });
});
