import { Group, Pill } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useDepartmentOptions, useDeviceOptions, usePersonaNames, useTerritoryOptions } from '../pickers/ScopePickers';
import { PERIOD_LABELS, journalTypeLabel, useActorOptions } from './JournalFilterFields';
import { splitList, splitTerritories, splitTypes, type JournalSearch } from './journal-search';

const T = UI_MESSAGES.journal;

/** `ГГГГ-ММ-ДДTЧЧ:ММ` → `ДД.ММ.ГГГГ ЧЧ:ММ`; время опускается, если оно — край дня. */
function formatBound(value: string, edge: string): string {
  const [date = '', time = ''] = value.split('T');
  const [year, month, day] = date.split('-');
  const text = `${day}.${month}.${year}`;
  return time === edge ? text : `${text} ${time}`;
}

function periodText(search: JournalSearch): string | null {
  const period = search.period ?? 'day';
  if (period !== 'custom') return period === 'day' ? null : PERIOD_LABELS[period];
  if (!search.from && !search.to) return null;
  const from = search.from && formatBound(search.from, '00:00');
  const to = search.to && formatBound(search.to, '23:59');
  if (from && to) return from === to ? from : T.periodRange(from, to);
  return from ? T.periodSince(from) : T.periodUntil(to!);
}

/** Подпись списка: первое значение и «и ещё N». */
function listText(labels: readonly string[]): string {
  return T.filterChipMore(labels[0] ?? '', labels.length - 1);
}

function labelsOf(
  ids: readonly string[],
  options: readonly { value: string; label: string }[],
  fallback: (id: string) => string = (id) => id,
): string[] {
  const byId = new Map(options.map((option) => [option.value, option.label]));
  return ids.map((id) => byId.get(id) ?? fallback(id));
}

/** Зона без имени (нет `territories.view` или скрыта) — номером: голое число в плашке непонятно. */
const territoryNumber = (id: string) => `#${id}`;

/**
 * Заданные условия фильтра плашками над лентой — видно, почему журнал
 * показывает не всё, и любое условие снимается крестиком, не заходя на
 * страницу фильтра.
 */
export function JournalActiveFilters({
  search,
  onChange,
}: {
  search: JournalSearch;
  onChange: (patch: Partial<JournalSearch>) => void;
}) {
  const personaIds = splitList(search.persona);
  const deviceIds = splitList(search.device);
  const departmentIds = splitList(search.dep);
  const actorIds = splitList(search.actor);
  const territoryIds = splitTerritories(search.territories);
  const types = splitTypes(search.types);

  const personas = usePersonaNames(personaIds);
  const devices = useDeviceOptions();
  const departments = useDepartmentOptions();
  const actors = useActorOptions();
  const territories = useTerritoryOptions();

  const period = periodText(search);
  const chips: { key: string; text: string; clear: Partial<JournalSearch> }[] = [];
  if (period) chips.push({ key: 'period', text: T.filterChip(T.periodLabel, period), clear: { period: undefined, from: undefined, to: undefined } });
  if (personaIds.length) chips.push({ key: 'persona', text: T.filterChip(T.filterPersonas, listText(personas.names)), clear: { persona: undefined } });
  if (departmentIds.length)
    chips.push({ key: 'dep', text: T.filterChip(T.filterDepartments, listText(labelsOf(departmentIds, departments.options))), clear: { dep: undefined } });
  if (actorIds.length) chips.push({ key: 'actor', text: T.filterChip(T.filterActors, listText(labelsOf(actorIds, actors.options))), clear: { actor: undefined } });
  if (deviceIds.length) chips.push({ key: 'device', text: T.filterChip(T.filterDevices, listText(labelsOf(deviceIds, devices.options))), clear: { device: undefined } });
  if (territoryIds.length)
    chips.push({
      key: 'territories',
      text: T.filterChip(T.filterTerritories, listText(labelsOf(territoryIds, territories.options, territoryNumber))),
      clear: { territories: undefined },
    });
  if (types.length) chips.push({ key: 'types', text: T.filterChip(T.filterTypes, listText(types.map(journalTypeLabel))), clear: { types: undefined } });
  if (search.q) chips.push({ key: 'q', text: T.filterChip(T.search, T.filterChipQuoted(search.q)), clear: { q: undefined } });
  // Архив условием не сужает, но ленту меняет — видно, что он включён, и снимается тем же крестиком.
  if (search.archive === 1) chips.push({ key: 'archive', text: T.archiveChip, clear: { archive: undefined } });

  if (chips.length === 0) return null;
  return (
    <Group gap="xs">
      {chips.map((chip) => (
        <Pill
          key={chip.key}
          size="md"
          withRemoveButton
          removeButtonProps={{ 'aria-label': T.filterChipRemove }}
          onRemove={() => onChange(chip.clear)}
          maw="100%"
        >
          {chip.text}
        </Pill>
      ))}
    </Group>
  );
}
