import { describe, expect, it } from 'bun:test';
import { buildDepartmentTree, departmentPathNames, flattenDepartmentTree, type DepartmentTreeInput } from './tree';

function node(id: string, parentId: string | null, sortOrder: number, name = id): DepartmentTreeInput {
  return { id, name, parentId, sortOrder };
}

describe('buildDepartmentTree', () => {
  it('собирает многоуровневое дерево', () => {
    const items = [
      node('root', null, 0, 'Корень'),
      node('child', 'root', 0, 'Ребёнок'),
      node('grandchild', 'child', 0, 'Внук'),
    ];

    const tree = buildDepartmentTree(items);

    expect(tree).toHaveLength(1);
    expect(tree[0]!.item.id).toBe('root');
    expect(tree[0]!.children).toHaveLength(1);
    expect(tree[0]!.children[0]!.item.id).toBe('child');
    expect(tree[0]!.children[0]!.children[0]!.item.id).toBe('grandchild');
  });

  it('несколько корней', () => {
    const items = [node('a', null, 0, 'А'), node('b', null, 1, 'Б')];

    const tree = buildDepartmentTree(items);

    expect(tree.map((n) => n.item.id)).toEqual(['a', 'b']);
  });

  it('соседи упорядочены по sortOrder, затем по имени', () => {
    const items = [
      node('c', null, 1, 'Ася'),
      node('a', null, 1, 'Борис'),
      node('b', null, 0, 'Вадим'),
    ];

    const tree = buildDepartmentTree(items);

    // sortOrder=0 первым, дальше при равном sortOrder=1 — по имени (localeCompare 'ru')
    expect(tree.map((n) => n.item.id)).toEqual(['b', 'c', 'a']);
  });

  it('узел с отсутствующим родителем становится корнем', () => {
    const items = [node('orphan', 'missing-parent', 0, 'Сирота'), node('root', null, 0, 'Корень')];

    const tree = buildDepartmentTree(items);

    expect(tree.map((n) => n.item.id).sort()).toEqual(['orphan', 'root']);
  });
});

describe('flattenDepartmentTree', () => {
  it('обход в глубину с уровнями', () => {
    const items = [node('root', null, 0), node('child', 'root', 0), node('grandchild', 'child', 0)];
    const tree = buildDepartmentTree(items);

    const flat = flattenDepartmentTree(tree);

    expect(flat).toEqual([
      { item: items[0]!, level: 0 },
      { item: items[1]!, level: 1 },
      { item: items[2]!, level: 2 },
    ]);
  });

  it('несколько корней с поддеревьями идут друг за другом', () => {
    const items = [
      node('a', null, 0),
      node('a-child', 'a', 0),
      node('b', null, 1),
    ];
    const tree = buildDepartmentTree(items);

    const flat = flattenDepartmentTree(tree);

    expect(flat.map((n) => n.item.id)).toEqual(['a', 'a-child', 'b']);
  });
});

describe('departmentPathNames', () => {
  it('имена от корня до узла включительно', () => {
    const items = [
      node('root', null, 0, 'Компания'),
      node('child', 'root', 0, 'Отдел'),
      node('grandchild', 'child', 0, 'Группа'),
    ];

    expect(departmentPathNames(items, 'grandchild')).toEqual(['Компания', 'Отдел', 'Группа']);
  });

  it('для корня — массив из одного имени', () => {
    const items = [node('root', null, 0, 'Компания')];

    expect(departmentPathNames(items, 'root')).toEqual(['Компания']);
  });
});
