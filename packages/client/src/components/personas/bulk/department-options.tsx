import type { ComboboxLikeRenderOptionInput, ComboboxItem } from '@mantine/core';
import { buildDepartmentTree, flattenDepartmentTree, type PersonaReference } from '@reflex/shared';

/** Подразделения деревом — порядок и уровни как в панели фильтров списка (шаг 64). */
export function departmentOptions(reference: PersonaReference) {
  return flattenDepartmentTree(buildDepartmentTree(reference.departments)).map(({ item, level }) => ({
    value: item.id,
    label: item.name,
    level,
  }));
}

/**
 * Отступ по уровню — через renderOption, а не пробелами в label:
 * пробелы в label сломали бы поиск по названию (как в форме шага 62).
 */
export function renderDepartmentOption({ option }: ComboboxLikeRenderOptionInput<ComboboxItem>) {
  const level = (option as { level?: number }).level ?? 0;
  return <span style={{ paddingLeft: level * 16 }}>{option.label}</span>;
}
