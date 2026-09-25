import { VALIDITY_STATUSES, type BulkCondition, type PersonaFilter } from '@reflex/shared';

/**
 * Одно условие → фильтр с одним измерением (шаг 63). null — условию не
 * удовлетворяет никто.
 *
 * Дальше фильтр идёт через PersonaFilterService.toWhere — единственный путь
 * от фильтра к SQL: ловушка с NULL у должности решена там, и отбор массовой
 * операции совпадает со списком.
 */
export function bulkConditionToFilter(condition: BulkCondition): PersonaFilter | null {
  const mode = condition.negate ? 'exclude' : 'include';

  switch (condition.field) {
    case 'accessGroup':
      return { accessGroups: { mode, ids: condition.ids } };
    case 'department':
      return { departments: { mode, ids: condition.ids, withDescendants: condition.withDescendants } };
    case 'position':
      return { positions: { mode, ids: condition.ids } };
    case 'validity': {
      if (!condition.negate) return { validity: condition.statuses };
      // У срока в фильтре нет режима «кроме»: три статуса делят всех,
      // поэтому «НЕ истёк» — это «действует или ещё не начался».
      const rest = VALIDITY_STATUSES.filter((status) => !condition.statuses.includes(status));
      return rest.length > 0 ? { validity: rest } : null;
    }
  }
}
