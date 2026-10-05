import type { ComboboxItem, ComboboxLikeRenderOptionInput } from '@mantine/core';
import { buildDepartmentTree, flattenDepartmentTree } from '@reflex/shared';
import type { CSSProperties } from 'react';
import { IconCheck, IconFolder } from '../icons';

interface DepartmentInput {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
}

/** Опция выпадающего списка подразделений: уровень и есть ли вложенные — для отрисовки дерева. */
export interface DepartmentOption extends ComboboxItem {
  level: number;
  hasChildren: boolean;
}

/**
 * Подразделения деревом — порядок и уровни как в панели фильтров списка (шаг 64).
 * Одна функция на все выпадающие списки подразделений: форма сотрудника,
 * массовое изменение, фильтр журнала проходов.
 */
export function departmentOptions(departments: readonly DepartmentInput[]): DepartmentOption[] {
  const parents = new Set(departments.map((department) => department.parentId));
  return flattenDepartmentTree(buildDepartmentTree(departments)).map(({ item, level }) => ({
    value: item.id,
    label: item.name,
    level,
    hasChildren: parents.has(item.id),
  }));
}

/**
 * Строка дерева: направляющие линии по уровням, папка у подразделений с
 * вложенными, верхний уровень жирнее, галочка у выбранного.
 *
 * Отступ — через renderOption, а не пробелами в label: пробелы в label
 * сломали бы поиск по названию. Свой renderOption заменяет и галочку
 * Mantine — поэтому она нарисована здесь.
 */
export function renderDepartmentOption({ option, checked }: ComboboxLikeRenderOptionInput<ComboboxItem>) {
  const { level = 0, hasChildren = false } = option as Partial<DepartmentOption>;
  return (
    <span
      className="rx-tree-option"
      data-root={level === 0 || undefined}
      style={{ '--rx-tree-level': level } as CSSProperties}
    >
      {hasChildren ? (
        <IconFolder size={15} className="rx-tree-icon" />
      ) : (
        <span className="rx-tree-leaf" aria-hidden />
      )}
      <span className="rx-tree-label">{option.label}</span>
      {checked && <IconCheck size={15} className="rx-tree-check" />}
    </span>
  );
}
