import { Alert, Group, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import {
  NO_POSITION,
  UI_MESSAGES,
  VALIDITY_MAX_DATE,
  VALIDITY_MIN_DATE,
  type PersonaReference,
} from '@reflex/shared';
import type { DateDraft, DateMode, OperationDraft, OperationKind } from './bulk-draft';
import { departmentOptions, renderDepartmentOption } from '../../departments/department-options';

const T = UI_MESSAGES.personaBulk;

const KINDS: readonly OperationKind[] = ['accessGroup', 'department', 'position', 'validity', 'delete'];

export interface BulkOperationFieldsProps {
  operation: OperationDraft;
  reference: PersonaReference;
  canDelete: boolean;
  onChange: (patch: Partial<OperationDraft>) => void;
}

/** «Что сделать» (шаг 77): вид операции и её параметр. Состояние — у страницы. */
export function BulkOperationFields({ operation, reference, canDelete, onChange }: BulkOperationFieldsProps) {
  return (
    <Stack gap="sm">
      <Select
        label={T.operationLabel}
        maw={360}
        allowDeselect={false}
        // Удаление видно, но неактивно без права: оператор узнаёт, что оно есть и почему недоступно.
        data={KINDS.map((kind) => ({ value: kind, label: T.operations[kind], disabled: kind === 'delete' && !canDelete }))}
        value={operation.kind}
        onChange={(value) => value && onChange({ kind: value as OperationKind })}
        description={canDelete ? undefined : T.deleteUnavailable}
      />
      <OperationTarget operation={operation} reference={reference} onChange={onChange} />
    </Stack>
  );
}

function OperationTarget({ operation, reference, onChange }: Omit<BulkOperationFieldsProps, 'canDelete'>) {
  switch (operation.kind) {
    case 'accessGroup':
      return (
        <Select
          label={T.targetAccessGroup}
          maw={360}
          searchable
          data={reference.accessGroups.map((group) => ({ value: group.id, label: group.name }))}
          value={operation.accessGroupId}
          onChange={(value) => onChange({ accessGroupId: value })}
        />
      );
    case 'department':
      return (
        <Select
          label={T.targetDepartment}
          maw={360}
          searchable
          data={departmentOptions(reference.departments)}
          renderOption={renderDepartmentOption}
          value={operation.departmentId}
          onChange={(value) => onChange({ departmentId: value })}
        />
      );
    case 'position':
      return (
        <Select
          label={T.targetPosition}
          maw={360}
          searchable
          data={[
            { value: NO_POSITION, label: T.noPosition },
            ...reference.positions.map((position) => ({ value: position.id, label: position.name })),
          ]}
          value={operation.positionId}
          onChange={(value) => onChange({ positionId: value })}
        />
      );
    case 'validity':
      return (
        <Stack gap="sm">
          <DateChange label={T.validFrom} value={operation.validFrom} onChange={(validFrom) => onChange({ validFrom })} />
          <DateChange label={T.validUntil} value={operation.validUntil} onChange={(validUntil) => onChange({ validUntil })} />
        </Stack>
      );
    case 'delete':
      return (
        <Alert color="red" title={T.deleteWarningTitle} maw={640}>
          {T.deleteWarning}
        </Alert>
      );
  }
}

const DATE_MODES: readonly DateMode[] = ['keep', 'set', 'clear'];

function DateChange({ label, value, onChange }: { label: string; value: DateDraft; onChange: (value: DateDraft) => void }) {
  return (
    <Group gap="sm" wrap="wrap" align="center">
      <Text size="sm" w={150}>
        {label}
      </Text>
      <SegmentedControl
        size="xs"
        data={DATE_MODES.map((mode) => ({ value: mode, label: T.dateModes[mode] }))}
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode: mode as DateMode })}
      />
      {value.mode === 'set' && (
        // Поле даты — как в форме сотрудника: @mantine/dates в проекте нет.
        <TextInput
          type="date"
          min={VALIDITY_MIN_DATE}
          max={VALIDITY_MAX_DATE}
          value={value.date}
          onChange={(event) => onChange({ ...value, date: event.currentTarget.value })}
          aria-label={label}
        />
      )}
    </Group>
  );
}
