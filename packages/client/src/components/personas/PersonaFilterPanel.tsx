import { Button, Checkbox, Chip, Collapse, Group, MultiSelect, Paper, Pill, SegmentedControl, Stack, Text } from '@mantine/core';
import {
  NO_POSITION,
  PHOTO_FILTER_STATUSES,
  UI_MESSAGES,
  VALIDITY_STATUSES,
  buildDepartmentTree,
  flattenDepartmentTree,
  type FilterMode,
  type PersonaFilter,
  type PersonaReference,
  type PhotoFilterStatus,
  type ValidityStatus,
} from '@reflex/shared';
import { useState } from 'react';

const MESSAGES = UI_MESSAGES.personaFilters;

/** Число заданных измерений фильтра — для подписи «Фильтры (2)». */
export function countActiveDimensions(filter: PersonaFilter): number {
  return [filter.departments, filter.positions, filter.accessGroups, filter.validity, filter.photo].filter(Boolean).length;
}

type ModeDimension = 'departments' | 'positions' | 'accessGroups';

interface Draft {
  modes: Record<ModeDimension, FilterMode>;
  withDescendants: boolean;
}

export interface PersonaFilterPanelProps {
  expanded: boolean;
  filter: PersonaFilter;
  reference: PersonaReference | undefined;
  onChange: (filter: PersonaFilter) => void;
}

/**
 * Панель фильтров над списком сотрудников (шаг 64). Сам фильтр живёт
 * только в URL: панель получает его пропом и отдаёт новый через onChange.
 *
 * Локально хранится лишь «черновик» режима и галочки «С вложенными» для
 * измерений, где ещё ничего не выбрано. Пустое измерение в PersonaFilter
 * не существует вовсе (схема требует min(1) id), и без черновика режим
 * «Кроме», выбранный до значений, сбрасывался бы обратно в «Только».
 * На то, кого показывает список, черновик не влияет.
 */
export function PersonaFilterPanel({ expanded, filter, reference, onChange }: PersonaFilterPanelProps) {
  const [draft, setDraft] = useState<Draft>({
    modes: { departments: 'include', positions: 'include', accessGroups: 'include' },
    // По умолчанию включено: выбирая отдел, чаще всего имеют в виду его целиком.
    withDescendants: true,
  });

  const departmentMode = filter.departments?.mode ?? draft.modes.departments;
  const withDescendants = filter.departments?.withDescendants ?? draft.withDescendants;

  function modeOf(dimension: ModeDimension): FilterMode {
    return filter[dimension]?.mode ?? draft.modes[dimension];
  }

  function changeMode(dimension: ModeDimension, mode: FilterMode) {
    setDraft((prev) => ({ ...prev, modes: { ...prev.modes, [dimension]: mode } }));
    const current = filter[dimension];
    if (current) onChange({ ...filter, [dimension]: { ...current, mode } });
  }

  function changeDepartments(ids: string[]) {
    onChange({
      ...filter,
      departments: ids.length > 0 ? { mode: departmentMode, ids, withDescendants } : undefined,
    });
  }

  function changeWithDescendants(value: boolean) {
    setDraft((prev) => ({ ...prev, withDescendants: value }));
    if (filter.departments) onChange({ ...filter, departments: { ...filter.departments, withDescendants: value } });
  }

  function changePositions(ids: string[]) {
    onChange({ ...filter, positions: ids.length > 0 ? { mode: modeOf('positions'), ids } : undefined });
  }

  function changeAccessGroups(ids: string[]) {
    onChange({ ...filter, accessGroups: ids.length > 0 ? { mode: modeOf('accessGroups'), ids } : undefined });
  }

  function changeValidity(values: string[]) {
    // Порядок статусов — как в VALIDITY_STATUSES, а не в порядке нажатий:
    // одинаковый фильтр даёт одинаковый URL.
    const statuses = VALIDITY_STATUSES.filter((status) => values.includes(status));
    onChange({ ...filter, validity: statuses.length > 0 ? statuses : undefined });
  }

  function changePhoto(values: string[]) {
    // Порядок — как в PHOTO_FILTER_STATUSES, по той же причине, что у срока.
    const statuses = PHOTO_FILTER_STATUSES.filter((status) => values.includes(status));
    onChange({ ...filter, photo: statuses.length > 0 ? statuses : undefined });
  }

  const departmentOptions = reference
    ? flattenDepartmentTree(buildDepartmentTree(reference.departments)).map(({ item, level }) => ({
        value: item.id,
        label: item.name,
        level,
      }))
    : [];
  const positionOptions = [
    { value: NO_POSITION, label: MESSAGES.noPosition },
    ...(reference?.positions ?? []).map((position) => ({ value: position.id, label: position.name })),
  ];
  const accessGroupOptions = (reference?.accessGroups ?? []).map((group) => ({ value: group.id, label: group.name }));

  return (
    <Collapse expanded={expanded}>
      <Paper withBorder p="md">
        <Stack gap="sm">
          <DimensionRow label={MESSAGES.departments} mode={departmentMode} onModeChange={(mode) => changeMode('departments', mode)}>
            <MultiSelect
              flex={1}
              searchable
              clearable
              placeholder={filter.departments ? undefined : MESSAGES.anyValue}
              data={departmentOptions}
              value={filter.departments?.ids ?? []}
              onChange={changeDepartments}
              // Отступ по уровню — через renderOption, а не пробелами в label:
              // пробелы в label сломали бы поиск по названию (как в форме шага 62).
              renderOption={({ option }) => {
                const level = (option as { level?: number }).level ?? 0;
                return <span style={{ paddingLeft: level * 16 }}>{option.label}</span>;
              }}
            />
            <Checkbox
              label={MESSAGES.withDescendants}
              checked={withDescendants}
              onChange={(event) => changeWithDescendants(event.currentTarget.checked)}
            />
          </DimensionRow>

          <DimensionRow label={MESSAGES.positions} mode={modeOf('positions')} onModeChange={(mode) => changeMode('positions', mode)}>
            <MultiSelect
              flex={1}
              searchable
              clearable
              placeholder={filter.positions ? undefined : MESSAGES.anyValue}
              data={positionOptions}
              value={filter.positions?.ids ?? []}
              onChange={changePositions}
            />
          </DimensionRow>

          <DimensionRow
            label={MESSAGES.accessGroups}
            mode={modeOf('accessGroups')}
            onModeChange={(mode) => changeMode('accessGroups', mode)}
          >
            <MultiSelect
              flex={1}
              searchable
              clearable
              placeholder={filter.accessGroups ? undefined : MESSAGES.anyValue}
              data={accessGroupOptions}
              value={filter.accessGroups?.ids ?? []}
              onChange={changeAccessGroups}
            />
          </DimensionRow>

          {/* Режима «Только/Кроме» у срока нет: три статуса и так делят всех. */}
          <Group gap="md" wrap="nowrap">
            <Text size="sm" w={LABEL_WIDTH}>
              {MESSAGES.validity}
            </Text>
            <Chip.Group multiple value={filter.validity ?? []} onChange={changeValidity}>
              <Group gap="xs">
                {VALIDITY_STATUSES.map((status) => (
                  <Chip key={status} value={status}>
                    {MESSAGES.validityStatus[status]}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          </Group>

          {/* Фото и приговор терминала: «Не подходит» — кому загрузить другое фото. */}
          <Group gap="md" wrap="nowrap">
            <Text size="sm" w={LABEL_WIDTH}>
              {MESSAGES.photo}
            </Text>
            <Chip.Group multiple value={filter.photo ?? []} onChange={changePhoto}>
              <Group gap="xs">
                {PHOTO_FILTER_STATUSES.map((status) => (
                  <Chip key={status} value={status}>
                    {MESSAGES.photoStatus[status]}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
          </Group>

          <Group justify="flex-end">
            <Button variant="subtle" disabled={countActiveDimensions(filter) === 0} onClick={() => onChange({})}>
              {MESSAGES.reset}
            </Button>
          </Group>
        </Stack>
      </Paper>
    </Collapse>
  );
}

const LABEL_WIDTH = 130;

interface DimensionRowProps {
  label: string;
  mode: FilterMode;
  onModeChange: (mode: FilterMode) => void;
  children: React.ReactNode;
}

function DimensionRow({ label, mode, onModeChange, children }: DimensionRowProps) {
  return (
    <Group gap="md" wrap="nowrap" align="center">
      <Text size="sm" w={LABEL_WIDTH}>
        {label}
      </Text>
      <SegmentedControl
        size="xs"
        value={mode}
        onChange={(value) => onModeChange(value as FilterMode)}
        data={[
          { value: 'include', label: MESSAGES.modeInclude },
          { value: 'exclude', label: MESSAGES.modeExclude },
        ]}
      />
      {children}
    </Group>
  );
}

export interface PersonaFilterSummaryProps {
  filter: PersonaFilter;
  reference: PersonaReference | undefined;
  onChange: (filter: PersonaFilter) => void;
}

/**
 * Плашки активных измерений — видны и при свёрнутой панели. Забытый
 * свёрнутый фильтр — главная причина вопроса «куда делись сотрудники»
 * (примечание к шагу 64), поэтому сводка важнее самой панели.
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
