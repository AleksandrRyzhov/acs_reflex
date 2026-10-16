import { Alert, Badge, Button, Group, Modal, Select, Skeleton, Stack, Text } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  firstOpenAssignmentDate,
  isAssignmentPending,
  localDateString,
  type SavePersonaWorkScheduleDto,
  type WorkScheduleAssignmentRow,
  type WorkScheduleAssignments,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { workScheduleAssignmentsApi, workSchedulesApi, type AssignmentOwner } from '../../api/work-time';
import { usePermission } from '../../hooks/usePermission';
import { formatDateOnly } from '../../lib/format';
import { applyServerFieldErrors, revealFormErrors } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { GatedButton } from '../common/GatedButton';

const T = UI_MESSAGES.workTime.assignment;

/** Значение Select для «Как у подразделения» (у сотрудника — `workScheduleId: null`). */
const AS_DEPARTMENT = 'department';

/** Высота заглушки, пока грузится: блок карточки не прыгает. */
const SKELETON_HEIGHT = 132;

export function assignmentQueryKey(owner: AssignmentOwner) {
  return owner.kind === 'department'
    ? queryKeys.workScheduleAssignments.department(owner.id)
    : queryKeys.workScheduleAssignments.persona(owner.id);
}

/** «01.11» — дата без года в бейдже будущей строки и в предпросмотре. */
const dayMonth = (date: string) => formatDateOnly(date).slice(0, 5);

/** Имя строки истории: график или «Как у подразделения» (строка сотрудника с `null`). */
const rowName = (row: WorkScheduleAssignmentRow) => row.workScheduleName ?? T.asDepartment;

/**
 * Назначение графика работы с даты (шаг 152) — общий блок подразделения
 * (в шторке дерева) и сотрудника (в карточке): что действует сейчас и откуда,
 * история (будущую строку можно отменить, действующие — нет), «Изменить график».
 */
export function WorkScheduleAssignment({ owner }: { owner: AssignmentOwner }) {
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [cancelling, setCancelling] = useState<WorkScheduleAssignmentRow | null>(null);
  const today = localDateString(new Date());
  const canManage = usePermission('workTime.manage');

  const assignments = useQuery({
    queryKey: assignmentQueryKey(owner),
    queryFn: () => workScheduleAssignmentsApi.get(owner),
  });

  const cancel = useMutation({
    mutationFn: (validFrom: string) => workScheduleAssignmentsApi.remove(owner, validFrom),
    onSuccess: () => {
      // Назначения подразделения меняют «сейчас» у всех внутри — перечитать все.
      void queryClient.invalidateQueries({ queryKey: queryKeys.workScheduleAssignments.all });
      notify.success(T.cancelled);
    },
    onSettled: () => setCancelling(null),
  });

  if (assignments.isPending) return <Skeleton h={SKELETON_HEIGHT} radius="md" />;

  if (assignments.isError) {
    return (
      <Alert color="red" title={assignments.error.message}>
        <Button variant="light" onClick={() => assignments.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  const { history } = assignments.data;
  const hasActive = history.some((row) => !isAssignmentPending(row.validFrom, today));

  return (
    <Stack gap="sm">
      <div>
        <Text size="xs" c="dimmed">
          {T.current}
        </Text>
        <EffectiveLine owner={owner} data={assignments.data} />
      </div>

      <div>
        <Text size="xs" c="dimmed" mb={4}>
          {T.history}
        </Text>
        {history.length === 0 ? (
          <Text size="sm" c="dimmed">
            {T.historyEmpty}
          </Text>
        ) : (
          <div className="rx-id-list">
            {history.map((row) => {
              const pending = isAssignmentPending(row.validFrom, today);
              return (
                <div key={row.validFrom} className="rx-id-row">
                  <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
                    {pending && (
                      <Badge color="blue" style={{ flexShrink: 0 }}>
                        {T.pendingBadge(dayMonth(row.validFrom))}
                      </Badge>
                    )}
                    <Text size="sm" truncate>
                      {pending ? rowName(row) : T.historyRow(formatDateOnly(row.validFrom), rowName(row))}
                    </Text>
                  </Group>
                  {pending && (
                    <GatedButton
                      permission="workTime.manage"
                      size="compact-sm"
                      variant="subtle"
                      color="red"
                      onClick={() => setCancelling(row)}
                    >
                      {T.cancelPending}
                    </GatedButton>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {hasActive && canManage && (
          <Text size="xs" c="dimmed" mt={6}>
            {T.activeHint}
          </Text>
        )}
      </div>

      <Group>
        <GatedButton permission="workTime.manage" variant="default" onClick={() => setChanging(true)}>
          {T.change}
        </GatedButton>
      </Group>

      <Modal opened={changing} onClose={() => setChanging(false)} title={T.modalTitle}>
        {/* Форма монтируется на каждое открытие — дата снова «сегодня». */}
        {changing && <ChangeForm owner={owner} data={assignments.data} today={today} onClose={() => setChanging(false)} />}
      </Modal>

      <ConfirmModal
        opened={cancelling !== null}
        title={T.cancelPendingTitle}
        message={cancelling ? T.cancelPendingMessage(formatDateOnly(cancelling.validFrom), rowName(cancelling)) : ''}
        confirmLabel={T.cancelPendingConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={cancel.isPending}
        onConfirm={() => cancelling && cancel.mutate(cancelling.validFrom)}
        onClose={() => setCancelling(null)}
      />
    </Stack>
  );
}

/** «5/2 офис», «5/2 офис · по подразделению «Склад»», «не назначен». */
function EffectiveLine({ owner, data }: { owner: AssignmentOwner; data: WorkScheduleAssignments }) {
  const { effective } = data;
  if (effective.source === 'none' || !effective.name) {
    return (
      <Text size="sm" fw={500} c="dimmed">
        {T.notAssigned}
      </Text>
    );
  }
  // У подразделения своя строка — без «по подразделению»: и так понятно, чьё.
  const inherited =
    effective.source === 'department' && !(owner.kind === 'department' && effective.departmentId === owner.id);
  return (
    <Text size="sm" fw={500}>
      {effective.name}
      {inherited && effective.departmentName && (
        <Text span size="sm" c="dimmed" fw={400}>
          {' · '}
          {T.fromDepartment(effective.departmentName)}
        </Text>
      )}
    </Text>
  );
}

interface ChangeFormValues {
  workScheduleId: string | null;
  validFrom: string | null;
}

function ChangeForm({
  owner,
  data,
  today,
  onClose,
}: {
  owner: AssignmentOwner;
  data: WorkScheduleAssignments;
  today: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const schedules = useQuery({ queryKey: queryKeys.workSchedules.list, queryFn: workSchedulesApi.list });
  const form = useForm<ChangeFormValues>({ initialValues: { workScheduleId: null, validFrom: today } });

  const options = [
    ...(owner.kind === 'persona' ? [{ value: AS_DEPARTMENT, label: T.asDepartment }] : []),
    ...(schedules.data ?? []).map((schedule) => ({ value: schedule.id, label: schedule.name })),
  ];

  const save = useMutation({
    mutationFn: (dto: SavePersonaWorkScheduleDto) => workScheduleAssignmentsApi.save(owner, dto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workScheduleAssignments.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workSchedules.all });
      notify.success(T.saved);
      onClose();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  function handleSubmit(values: ChangeFormValues) {
    const errors: Record<string, string> = {};
    if (!values.workScheduleId) errors.workScheduleId = T.selectSchedule;
    if (!values.validFrom) errors.validFrom = UI_MESSAGES.workTime.selectDate;
    if (!values.workScheduleId || !values.validFrom) return form.setErrors(errors);
    save.mutate({
      validFrom: values.validFrom,
      workScheduleId: values.workScheduleId === AS_DEPARTMENT ? null : values.workScheduleId,
    });
  }

  const preview = changePreview(owner, data, form.values, options);

  return (
    <form onSubmit={form.onSubmit(handleSubmit, revealFormErrors)}>
      <Stack gap="md">
        {schedules.isSuccess && schedules.data.length === 0 && (
          <Alert color="orange" variant="light">
            {T.noSchedules}
          </Alert>
        )}
        <Select
          label={T.schedule}
          placeholder={T.selectSchedule}
          data={options}
          searchable
          withAsterisk
          {...form.getInputProps('workScheduleId')}
        />
        <DateInput
          label={T.validFrom}
          description={T.validFromHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          valueFormat="DD.MM.YYYY"
          minDate={firstOpenAssignmentDate(today)}
          withAsterisk
          {...form.getInputProps('validFrom')}
        />
        {preview && (
          <Alert color="gray" variant="light" title={T.preview}>
            {preview}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm" mt="sm">
          <Button variant="default" onClick={onClose}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {UI_MESSAGES.common.save}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/**
 * «С 15.10 вместо «5/2 офис» — «2/2 по 12 ч»». Что было на дату: своя строка
 * истории с наибольшей датой не позже выбранной; своей нет (или у сотрудника
 * «как у подразделения») — унаследованный график, известный на сегодня.
 */
function changePreview(
  owner: AssignmentOwner,
  data: WorkScheduleAssignments,
  values: ChangeFormValues,
  options: { value: string; label: string }[],
): string | null {
  if (!values.workScheduleId || !values.validFrom) return null;
  const date = values.validFrom;

  const own = data.history
    .filter((row) => row.validFrom <= date)
    .reduce<WorkScheduleAssignmentRow | null>((latest, row) => (!latest || row.validFrom > latest.validFrom ? row : latest), null);
  const { effective } = data;
  const inherited =
    effective.source === 'department' && !(owner.kind === 'department' && effective.departmentId === owner.id);
  // Унаследованный — с источником: «вместо «Офис» по подразделению «Склад»», иначе непонятно, что меняется.
  const inheritedLabel =
    inherited && effective.name
      ? [T.quoted(effective.name), ...(effective.departmentName ? [T.fromDepartment(effective.departmentName)] : [])].join(' ')
      : null;
  const oldId = own?.workScheduleId ?? null;
  const oldLabel = oldId ? T.quoted(own?.workScheduleName ?? '') : inheritedLabel ?? T.noneLabel;

  const newId = values.workScheduleId === AS_DEPARTMENT ? null : values.workScheduleId;
  if (own && own.validFrom === date && own.workScheduleId === newId) return T.noChange;
  const newLabel =
    newId === null
      ? T.asDepartmentLabel
      : T.quoted(options.find((option) => option.value === newId)?.label ?? '');
  return T.assignmentChange(dayMonth(date), oldLabel, newLabel);
}
