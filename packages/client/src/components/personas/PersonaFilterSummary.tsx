import { Pill } from '@mantine/core';
import {
  NO_POSITION,
  UI_MESSAGES,
  type PersonaFilter,
  type PersonaReference,
  type PhotoFilterStatus,
  type ValidityStatus,
} from '@reflex/shared';

const MESSAGES = UI_MESSAGES.personaFilters;

/** Число заданных измерений фильтра. */
export function countActiveDimensions(filter: PersonaFilter): number {
  return [filter.departments, filter.positions, filter.accessGroups, filter.validity, filter.photo].filter(Boolean).length;
}

export interface PersonaFilterSummaryProps {
  filter: PersonaFilter;
  reference: PersonaReference | undefined;
  onChange: (filter: PersonaFilter) => void;
}

/**
 * Плашки активного фильтра над списком сотрудников. Панели фильтров
 * на экране больше нет, но фильтр по-прежнему приходит ссылкой (например,
 * `?photo=rejected` из уведомления о фото, не принятом терминалом).
 * Без плашек такой список выглядел бы как «куда делись сотрудники»:
 * плашка объясняет отбор и снимает его крестиком.
 */
export function PersonaFilterSummary({ filter, reference, onChange }: PersonaFilterSummaryProps) {
  const pills: Array<{ key: keyof PersonaFilter; text: string }> = [];

  if (filter.departments) {
    pills.push({
      key: 'departments',
      text: MESSAGES.departmentsSummary(
        filter.departments.mode,
        namesOf(filter.departments.ids, reference?.departments),
        filter.departments.withDescendants,
      ),
    });
  }
  if (filter.positions) {
    const ids = filter.positions.ids.filter((id) => id !== NO_POSITION);
    pills.push({
      key: 'positions',
      text: MESSAGES.positionsSummary(
        filter.positions.mode,
        namesOf(ids, reference?.positions),
        filter.positions.ids.includes(NO_POSITION),
      ),
    });
  }
  if (filter.accessGroups) {
    pills.push({
      key: 'accessGroups',
      text: MESSAGES.accessGroupsSummary(filter.accessGroups.mode, namesOf(filter.accessGroups.ids, reference?.accessGroups)),
    });
  }
  if (filter.validity) {
    pills.push({ key: 'validity', text: MESSAGES.validitySummary(filter.validity as ValidityStatus[]) });
  }
  if (filter.photo) {
    pills.push({ key: 'photo', text: MESSAGES.photoSummary(filter.photo as PhotoFilterStatus[]) });
  }

  if (pills.length === 0) return null;

  return (
    <Pill.Group>
      {pills.map((pill) => (
        <Pill
          key={pill.key}
          size="md"
          withRemoveButton
          removeButtonProps={{ 'aria-label': MESSAGES.removeDimension }}
          onRemove={() => onChange({ ...filter, [pill.key]: undefined })}
        >
          {pill.text}
        </Pill>
      ))}
    </Pill.Group>
  );
}

/** id → имена из справочника; пока справочник грузится, плашка остаётся без имён ненадолго. */
function namesOf(ids: readonly string[], items: ReadonlyArray<{ id: string; name: string }> | undefined): string[] {
  if (!items) return [];
  const byId = new Map(items.map((item) => [item.id, item.name]));
  return ids.map((id) => byId.get(id) ?? MESSAGES.unknownItem);
}
