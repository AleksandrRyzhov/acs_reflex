import { Button, Checkbox, CloseButton, Group, MultiSelect, Select, Stack, Text } from '@mantine/core';
import {
  BULK_MAX_CONDITIONS,
  NO_POSITION,
  UI_MESSAGES,
  VALIDITY_STATUSES,
  type PersonaReference,
} from '@reflex/shared';
import type { ConditionField, ConditionRow } from './bulk-draft';
import { departmentOptions, renderDepartmentOption } from '../../departments/department-options';

const T = UI_MESSAGES.personaBulk;

const FIELDS: readonly ConditionField[] = ['accessGroup', 'department', 'position', 'validity'];

export interface BulkConditionRowsProps {
  rows: readonly ConditionRow[];
  reference: PersonaReference;
  onChange: (key: number, patch: Partial<ConditionRow>) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
}

/** Строки условий «Кого изменить» (шаг 77). Состояние — у страницы. */
export function BulkConditionRows({ rows, reference, onChange, onAdd, onRemove }: BulkConditionRowsProps) {
  return (
    <Stack gap="sm">
      {rows.map((row, index) => (
        <ConditionLine
          key={row.key}
          row={row}
          first={index === 0}
          // Единственную строку удалить нельзя: условие нужно хотя бы одно.
          removable={rows.length > 1}
          reference={reference}
          onChange={(patch) => onChange(row.key, patch)}
          onRemove={() => onRemove(row.key)}
        />
      ))}
      <Group gap="sm">
        <Button variant="subtle" px={0} disabled={rows.length >= BULK_MAX_CONDITIONS} onClick={onAdd}>
          {T.addCondition}
        </Button>
        {rows.length >= BULK_MAX_CONDITIONS && (
          <Text size="sm" c="dimmed">
            {T.conditionsLimit(BULK_MAX_CONDITIONS)}
          </Text>
        )}
      </Group>
    </Stack>
  );
}

interface ConditionLineProps {
  row: ConditionRow;
  first: boolean;
  removable: boolean;
  reference: PersonaReference;
  onChange: (patch: Partial<ConditionRow>) => void;
  onRemove: () => void;
}

function ConditionLine({ row, first, removable, reference, onChange, onRemove }: ConditionLineProps) {
  const negateLabels = first ? T.firstNegate : T.nextNegate;

  return (
    <Group gap="sm" wrap="wrap" align="flex-start">
      {!first && (
        <Select
          w={90}
          allowDeselect={false}
          data={[
            { value: 'and', label: T.joinAnd },
            { value: 'or', label: T.joinOr },
          ]}
          value={row.join}
          onChange={(value) => value && onChange({ join: value as ConditionRow['join'] })}
        />
      )}
      <Select
        w={first ? 240 : 140}
        allowDeselect={false}
        data={[
          { value: 'positive', label: negateLabels.positive },
          { value: 'negative', label: negateLabels.negative },
        ]}
        value={row.negate ? 'negative' : 'positive'}
        onChange={(value) => value && onChange({ negate: value === 'negative' })}
      />
      <Select
        w={180}
        allowDeselect={false}
        data={FIELDS.map((field) => ({ value: field, label: T.fields[field] }))}
        value={row.field}
        // Значения одного параметра для другого бессмысленны — очищаем.
        onChange={(value) => value && value !== row.field && onChange({ field: value as ConditionField, values: [] })}
      />
      <MultiSelect
        flex={1}
        miw={220}
        searchable
        placeholder={row.values.length === 0 ? T.valuesPlaceholder : undefined}
        data={valueOptions(row.field, reference)}
        value={row.values}
        onChange={(values) => onChange({ values })}
        renderOption={row.field === 'department' ? renderDepartmentOption : undefined}
      />
      {row.field === 'department' && (
        <Checkbox
          mt={8}
          label={T.withDescendants}
          checked={row.withDescendants}
          onChange={(event) => onChange({ withDescendants: event.currentTarget.checked })}
        />
      )}
      {removable && <CloseButton mt={4} aria-label={T.removeCondition} onClick={onRemove} />}
    </Group>
  );
}

function valueOptions(field: ConditionField, reference: PersonaReference) {
  switch (field) {
    case 'accessGroup':
      return reference.accessGroups.map((group) => ({ value: group.id, label: group.name }));
    case 'department':
      return departmentOptions(reference.departments);
    case 'position':
      return [
        { value: NO_POSITION, label: T.noPosition },
        ...reference.positions.map((position) => ({ value: position.id, label: position.name })),
      ];
    case 'validity':
      return VALIDITY_STATUSES.map((status) => ({ value: status, label: T.validityStatus[status] }));
  }
}
