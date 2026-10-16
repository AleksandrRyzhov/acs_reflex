import { Button, Card, Grid, Group, Menu, NumberInput, SimpleGrid, Stack, Switch, Text, TextInput } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import {
  localDateString,
  saveWorkScheduleSchema,
  UI_MESSAGES,
  WORK_CALCULATIONS,
  WORK_CYCLE_MAX_LENGTH,
  WORK_CYCLE_MIN_LENGTH,
  WORK_SCHEDULE_KINDS,
  WORK_TOLERANCE_MAX_MINUTES,
  type SaveWorkScheduleDto,
  type WorkScheduleItem,
  type WorkScheduleKind,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { workSchedulesApi } from '../../api/work-time';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { OptionCards } from '../common/OptionCards';
import { IconChevronDown } from '../icons';
import { DaysTable } from './DaysTable';
import {
  buildSchedule,
  daysForKind,
  emptyFormValues,
  formFieldPath,
  previewDefinition,
  resizeDays,
  scheduleToFormValues,
  TEMPLATE_IDS,
  templateValues,
  type TemplateId,
  type WorkScheduleFormValues,
} from './schedule-form';
import { SchedulePreview } from './SchedulePreview';
import { revealFormErrors } from '../../lib/forms';

const T = UI_MESSAGES.workTime;

export interface WorkScheduleEditorProps {
  /** Нет — новый график. */
  schedule?: WorkScheduleItem;
  /** Без `workTime.manage`: поля отключены, сохранения нет. */
  readOnly: boolean;
}

/**
 * Редактор графика работы (шаг 151): слева форма, справа — предпросмотр на
 * два месяца, который пересчитывается на каждое изменение без запросов к
 * серверу (кроме праздников).
 */
export function WorkScheduleEditor({ schedule, readOnly }: WorkScheduleEditorProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isEdit = schedule !== undefined;
  const today = localDateString(new Date());

  const form = useForm<WorkScheduleFormValues>({
    initialValues: schedule ? scheduleToFormValues(schedule) : emptyFormValues(today),
  });
  const [pendingTemplate, setPendingTemplate] = useState<TemplateId | null>(null);
  // После сохранения уходим к списку без вопроса «уйти без сохранения?».
  const leavingAfterSave = useRef(false);

  const dirty = !readOnly && form.isDirty();
  const leave = useBlocker({
    shouldBlockFn: () => dirty && !leavingAfterSave.current,
    enableBeforeUnload: () => dirty && !leavingAfterSave.current,
    disabled: !dirty,
    withResolver: true,
  });

  const submit = useMutation({
    mutationFn: (dto: SaveWorkScheduleDto) => (isEdit ? workSchedulesApi.update(schedule.id, dto) : workSchedulesApi.create(dto)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workSchedules.all });
      notify.success(isEdit ? T.updated : T.created);
      leavingAfterSave.current = true;
      void navigate({ to: '/work-time', search: { tab: 'schedules' } });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        setErrors(error.fieldErrors);
        return;
      }
      // Свой onError отключает общую нотификацию mutationCache — показываем сами.
      notify.error(error);
    },
  });

  /** Ошибки по путям схемы (`days.3.startMinute`) — на свои поля формы. */
  function setErrors(errors: Record<string, string>) {
    const mapped: Record<string, string> = {};
    for (const [path, message] of Object.entries(errors)) {
      mapped[formFieldPath(path, form.values.kind)] ??= message;
    }
    form.setErrors(mapped);
  }

  function handleSubmit(values: WorkScheduleFormValues) {
    const built = buildSchedule(values);
    if (built.invalidTimes.length > 0 || built.invalidNorms.length > 0) {
      form.setErrors({
        ...Object.fromEntries(built.invalidTimes.map((path) => [path, T.invalidTime])),
        ...Object.fromEntries(built.invalidNorms.map((path) => [path, T.invalidNorm])),
      });
      return;
    }
    // Та же схема, что у сервера: ошибка видна у поля до отправки.
    const parsed = saveWorkScheduleSchema.safeParse(built.dto);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message])));
      return;
    }
    submit.mutate(built.dto);
  }

  function changeKind(kind: WorkScheduleKind) {
    form.setValues({ kind, days: daysForKind(form.values, kind), cycleAnchor: form.values.cycleAnchor ?? (kind === 'cycle' ? today : null) });
    form.clearErrors();
  }

  function changeCycleLength(value: number | string) {
    form.setFieldValue('cycleLength', value);
    const length = Number(value);
    if (Number.isInteger(length) && length >= WORK_CYCLE_MIN_LENGTH && length <= WORK_CYCLE_MAX_LENGTH) {
      form.setFieldValue('days', resizeDays(form.values.days, length));
    }
  }

  function chooseTemplate(id: TemplateId) {
    // Дни уже правили — спросить, прежде чем заменить.
    if (form.isDirty('days') || form.isDirty('kind')) setPendingTemplate(id);
    else applyTemplate(id);
  }

  function applyTemplate(id: TemplateId) {
    const values = templateValues(id, today);
    form.setValues({ ...values, name: form.values.name.trim() === '' ? T.templateNames[id] : form.values.name });
    form.clearErrors();
    setPendingTemplate(null);
  }

  function copyMondayToWeekdays() {
    const monday = form.values.days[0]!;
    form.setFieldValue(
      'days',
      form.values.days.map((day, index) => (index >= 1 && index <= 4 ? { ...monday } : day)),
    );
  }

  function cancel() {
    void navigate({ to: '/work-time', search: { tab: 'schedules' } });
  }

  const definition = useMemo(() => previewDefinition(form.values), [form.values]);
  const kind = form.values.kind;

  return (
    <>
      <form onSubmit={form.onSubmit(handleSubmit, revealFormErrors)}>
        <Grid gap="md" align="flex-start">
          <Grid.Col span={{ base: 12, lg: 7 }}>
            <Card padding="md">
              <Stack gap="lg">
                <TextInput
                  label={T.name}
                  placeholder={T.namePlaceholder}
                  disabled={readOnly}
                  withAsterisk
                  {...form.getInputProps('name')}
                />

                <OptionCards
                  label={T.kind}
                  value={kind}
                  options={WORK_SCHEDULE_KINDS}
                  title={(option) => T.kindTitles[option]}
                  description={(option) => T.kindDescriptions[option]}
                  onChange={readOnly ? () => undefined : changeKind}
                />

                <Stack gap="sm">
                  <Group justify="space-between" gap="sm">
                    <Text fw={600} size="sm">
                      {T.daysTitle}
                    </Text>
                    {!readOnly && (
                      <Group gap="xs">
                        {kind !== 'cycle' && (
                          <Button variant="subtle" size="compact-sm" onClick={copyMondayToWeekdays}>
                            {T.copyMondayToWeekdays}
                          </Button>
                        )}
                        <Menu position="bottom-end">
                          <Menu.Target>
                            <Button variant="default" size="compact-sm" rightSection={<IconChevronDown size={14} />}>
                              {T.templates}
                            </Button>
                          </Menu.Target>
                          <Menu.Dropdown>
                            {TEMPLATE_IDS.map((id) => (
                              <Menu.Item key={id} onClick={() => chooseTemplate(id)}>
                                {T.templateNames[id]}
                              </Menu.Item>
                            ))}
                          </Menu.Dropdown>
                        </Menu>
                      </Group>
                    )}
                  </Group>

                  {kind === 'cycle' && (
                    <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
                      <NumberInput
                        label={T.cycleLength}
                        min={WORK_CYCLE_MIN_LENGTH}
                        max={WORK_CYCLE_MAX_LENGTH}
                        allowDecimal={false}
                        disabled={readOnly}
                        {...form.getInputProps('cycleLength')}
                        onChange={changeCycleLength}
                      />
                      <DateInput
                        label={T.cycleAnchor}
                        description={T.cycleAnchorHint}
                        inputWrapperOrder={['label', 'input', 'description', 'error']}
                        valueFormat="DD.MM.YYYY"
                        disabled={readOnly}
                        {...form.getInputProps('cycleAnchor')}
                      />
                    </SimpleGrid>
                  )}

                  <DaysTable form={form} readOnly={readOnly} />
                </Stack>

                <Stack gap="sm">
                  <Text fw={600} size="sm">
                    {T.tolerancesTitle}
                  </Text>
                  <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
                    <NumberInput
                      label={T.lateTolerance}
                      min={0}
                      max={WORK_TOLERANCE_MAX_MINUTES}
                      allowDecimal={false}
                      disabled={readOnly}
                      {...form.getInputProps('lateToleranceMinutes')}
                    />
                    <NumberInput
                      label={T.earlyTolerance}
                      min={0}
                      max={WORK_TOLERANCE_MAX_MINUTES}
                      allowDecimal={false}
                      disabled={readOnly}
                      {...form.getInputProps('earlyToleranceMinutes')}
                    />
                  </SimpleGrid>
                </Stack>

                <OptionCards
                  label={T.calculation}
                  value={form.values.calculation}
                  options={WORK_CALCULATIONS}
                  title={(option) => T.calculationTitles[option]}
                  description={(option) => T.calculationDescriptions[option]}
                  onChange={(option) => !readOnly && form.setFieldValue('calculation', option)}
                />

                {kind === 'cycle' ? (
                  <Switch
                    label={T.respectHolidays}
                    description={T.respectHolidaysCycleHint}
                    disabled={readOnly}
                    {...form.getInputProps('respectHolidays', { type: 'checkbox' })}
                  />
                ) : (
                  <Switch label={T.respectHolidays} description={T.respectHolidaysAlways} checked disabled />
                )}
              </Stack>

              {/* Прилипает к низу экрана: сохранить можно, не прокручивая длинный цикл. */}
              {!readOnly && (
                <Group justify="flex-end" gap="sm" className="rx-savebar">
                  <Button variant="default" onClick={cancel}>
                    {UI_MESSAGES.common.cancel}
                  </Button>
                  <Button type="submit" loading={submit.isPending}>
                    {UI_MESSAGES.common.save}
                  </Button>
                </Group>
              )}
            </Card>
          </Grid.Col>

          <Grid.Col span={{ base: 12, lg: 5 }}>
            <Card padding="md" className="rx-wt-preview">
              <SchedulePreview definition={definition} />
            </Card>
          </Grid.Col>
        </Grid>
      </form>

      <ConfirmModal
        opened={pendingTemplate !== null}
        title={T.templateConfirmTitle}
        message={pendingTemplate ? T.templateConfirmMessage(T.templateNames[pendingTemplate]) : ''}
        confirmLabel={T.templateConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        onConfirm={() => pendingTemplate && applyTemplate(pendingTemplate)}
        onClose={() => setPendingTemplate(null)}
      />

      <ConfirmModal
        opened={leave.status === 'blocked'}
        title={T.leaveTitle}
        message={T.leaveMessage}
        confirmLabel={T.leaveConfirm}
        cancelLabel={UI_MESSAGES.common.cancel}
        onConfirm={() => leave.proceed?.()}
        onClose={() => leave.reset?.()}
      />
    </>
  );
}
