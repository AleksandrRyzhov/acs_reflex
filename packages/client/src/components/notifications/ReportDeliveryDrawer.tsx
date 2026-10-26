import {
  Alert,
  Anchor,
  Button,
  Chip,
  Drawer,
  Fieldset,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import { useForm } from '@mantine/form';
import {
  formatErrorMessage,
  REPORT_DELIVERY_MAX_DAY_OF_MONTH,
  REPORT_MESSAGES,
  saveReportDeliverySchema,
  UI_MESSAGES,
  type ReportDeliveryFormat,
  type ReportDeliveryFrequency,
  type ReportDeliveryItem,
  type ReportPreset,
  type ReportType,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import { reportPresetsApi } from '../../api/reports';
import { useCurrentUser } from '../../hooks/useCurrentUser';
import { usePermission } from '../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { OptionCards } from '../common/OptionCards';
import { IconCalendar, IconClock, IconNote, IconReport, IconSend } from '../icons';
import { presetParamsSummary } from '../reports/preset-summary';
import {
  ALL_WEEKDAYS,
  initialDeliveryValues,
  toDeliveryDto,
  validateDeliveryForm,
  WORKING_WEEKDAYS,
  type DeliveryFormValues,
} from './delivery-form';
import { FormSection } from '../common/FormSection';
import { hasEmailRecipient, RecipientsSelect, useRecipientDirectory } from './RecipientsSelect';

const T = UI_MESSAGES.notifications.deliveries;
const NO_RECIPIENTS: ReportDeliveryItem['recipients'] = [];
/** Рекомендуемый вариант — первым. */
const FORMAT_OPTIONS: readonly ReportDeliveryFormat[] = ['both', 'pdf', 'summary'];

export type DeliveryDrawerTarget = { mode: 'create' } | { mode: 'edit'; delivery: ReportDeliveryItem };

/** Шторка рассылки отчёта (шаг 167): какой отчёт, когда, что и кому присылать. */
export function ReportDeliveryDrawer({ target, onClose }: { target: DeliveryDrawerTarget | null; onClose: () => void }) {
  const delivery = target?.mode === 'edit' ? target.delivery : null;
  return (
    <Drawer
      opened={target !== null}
      onClose={onClose}
      position="right"
      size="lg"
      title={
        <Stack gap={2}>
          <Text fw={600}>{delivery?.name ?? T.drawerNew}</Text>
          <Text size="sm" c="dimmed">
            {T.drawerSubtitle}
          </Text>
        </Stack>
      }
    >
      {/* Монтируется только открытой: форма начинается с данных рассылки при каждом открытии. */}
      {target && <DeliveryForm key={delivery?.id ?? 'new'} delivery={delivery} onDone={onClose} />}
    </Drawer>
  );
}

function DeliveryForm({ delivery, onDone }: { delivery: ReportDeliveryItem | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');
  const me = useCurrentUser();
  const [serverError, setServerError] = useState<string | null>(null);
  // Чужая рассылка: сервер примет только свой сохранённый отчёт — владелец сменится (шаг 166).
  const foreign = delivery !== null && me.data !== undefined && delivery.owner.id !== me.data.id;

  const form = useForm<DeliveryFormValues>({
    initialValues: initialDeliveryValues(delivery, foreign),
    validate: validateDeliveryForm,
  });
  const { values } = form;
  const recipients = useRecipientDirectory(delivery?.recipients ?? NO_RECIPIENTS);
  // Почта получает документ вложением; «только сводка» — без документа (шаг 171).
  const emailPdf = values.format !== 'summary' && hasEmailRecipient(recipients, values.recipientIds);

  const save = useMutation({
    mutationFn: (dto: ReturnType<typeof toDeliveryDto>) => {
      // Схема — только проверка: на сервер уходит вход (`time`), а не результат (`timeMinute`).
      saveReportDeliverySchema.parse(dto);
      return delivery ? notificationsApi.updateDelivery(delivery.id, dto) : notificationsApi.createDelivery(dto);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.deliveries });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(delivery ? T.updated : T.created);
      onDone();
    },
    onError: (error) => {
      if (applyServerFieldErrors(form, error)) return;
      setServerError(error instanceof ApiError ? error.message : formatErrorMessage('common.internal'));
    },
  });

  const run = useMutation({
    mutationFn: (id: string) => notificationsApi.runDelivery(id),
    onSuccess: () => notify.success(T.runQueued),
  });

  const setFrequency = (frequency: ReportDeliveryFrequency) => form.setFieldValue('frequency', frequency);

  return (
    <form
      onSubmit={form.onSubmit((formValues) => {
        setServerError(null);
        save.mutate(toDeliveryDto(formValues));
      }, revealFormErrors)}
    >
      <Fieldset variant="unstyled" disabled={!canManage}>
        <Stack gap="lg">
          {serverError && (
            <Alert color="red" onClose={() => setServerError(null)} withCloseButton>
              {serverError}
            </Alert>
          )}

          <FormSection icon={<IconNote size={16} />} title={T.sectionName}>
            <TextInput
              aria-label={T.sectionName}
              placeholder={T.namePlaceholder}
              data-autofocus
              withAsterisk
              {...form.getInputProps('name')}
            />
          </FormSection>

          <FormSection icon={<IconReport size={16} />} title={T.sectionReport}>
            {foreign && delivery && <Alert color="orange">{T.foreignOwner(delivery.owner.name)}</Alert>}
            <PresetField
              value={values.presetId}
              error={form.errors.presetId}
              onChange={(presetId) => form.setFieldValue('presetId', presetId)}
            />
          </FormSection>

          <FormSection icon={<IconCalendar size={16} />} title={T.sectionWhen}>
            <SegmentedControl
              aria-label={T.frequency}
              fullWidth
              value={values.frequency}
              onChange={(value) => setFrequency(value as ReportDeliveryFrequency)}
              data={[
                { value: 'daily', label: T.frequencyDaily },
                { value: 'monthly', label: T.frequencyMonthly },
              ]}
            />
            {values.frequency === 'daily' ? (
              <WeekdaysField
                value={values.weekdays}
                error={form.errors.weekdays}
                onChange={(weekdays) => form.setFieldValue('weekdays', weekdays)}
              />
            ) : (
              <NumberInput
                label={T.dayOfMonth}
                description={T.dayOfMonthHint}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                min={1}
                max={REPORT_DELIVERY_MAX_DAY_OF_MONTH}
                allowDecimal={false}
                allowNegative={false}
                maw={240}
                {...form.getInputProps('dayOfMonth')}
              />
            )}
            <TimeInput
              label={T.time}
              description={T.timeHint}
              inputWrapperOrder={['label', 'input', 'description', 'error']}
              leftSection={<IconClock size={16} />}
              maw={240}
              {...form.getInputProps('time')}
            />
            <Text size="sm" c="dimmed">
              {T.deliveryWhen({
                frequency: values.frequency,
                weekdays: values.weekdays.map(Number),
                dayOfMonth: typeof values.dayOfMonth === 'number' ? values.dayOfMonth : null,
                time: values.time || '—',
              })}
            </Text>
          </FormSection>

          <FormSection icon={<IconReport size={16} />} title={T.sectionFormat}>
            <OptionCards
              ariaLabel={T.sectionFormat}
              cols={1}
              value={values.format}
              options={FORMAT_OPTIONS}
              title={(format) => T.formats[format].title}
              description={(format) => T.formats[format].description}
              onChange={(format) => form.setFieldValue('format', format)}
            />
          </FormSection>

          <FormSection icon={<IconSend size={16} />} title={T.sectionRecipients}>
            <RecipientsSelect
              label={T.recipients}
              placeholder={T.recipientsPlaceholder}
              own={delivery?.recipients ?? NO_RECIPIENTS}
              value={values.recipientIds}
              onChange={(ids) => form.setFieldValue('recipientIds', ids)}
              error={form.errors.recipientIds}
              hint={emailPdf ? T.emailPdfHint : null}
            />
          </FormSection>
        </Stack>
      </Fieldset>

      <Group className="rx-drawer-footer" justify="space-between" gap="xs">
        {delivery ? (
          <RunButton dirty={form.isDirty()} loading={run.isPending} onClick={() => run.mutate(delivery.id)} />
        ) : (
          <span />
        )}
        <Group gap="sm" wrap="nowrap" ml="auto">
          <Button variant="default" onClick={onDone}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <GatedButton permission="notifications.manage" type="submit" loading={save.isPending}>
            {UI_MESSAGES.common.save}
          </GatedButton>
        </Group>
      </Group>
    </form>
  );
}

/** «Отправить сейчас» — только у сохранённой и без несохранённых правок: отправляется то, что на сервере. */
function RunButton({ dirty, loading, onClick }: { dirty: boolean; loading: boolean; onClick: () => void }) {
  const canManage = usePermission('notifications.manage');
  if (canManage && dirty) {
    return (
      <Tooltip label={T.runNeedsSave}>
        <span>
          <Button variant="subtle" disabled data-disabled>
            {T.runNow}
          </Button>
        </span>
      </Tooltip>
    );
  }
  return (
    <GatedButton permission="notifications.manage" variant="subtle" loading={loading} onClick={onClick}>
      {T.runNow}
    </GatedButton>
  );
}

/** Свои сохранённые отчёты, группами по типу; под выбором — параметры набора текстом. */
function PresetField({
  value,
  error,
  onChange,
}: {
  value: string | null;
  error: ReactNode;
  onChange: (presetId: string | null) => void;
}) {
  const presets = useQuery({ queryKey: queryKeys.reportPresets.list, queryFn: reportPresetsApi.list });
  const data = useMemo(() => {
    const groups = new Map<ReportType, { value: string; label: string }[]>();
    for (const preset of presets.data ?? []) {
      const items = groups.get(preset.reportType) ?? [];
      items.push({ value: preset.id, label: preset.name });
      groups.set(preset.reportType, items);
    }
    return [...groups.entries()].map(([type, items]) => ({ group: REPORT_MESSAGES.types[type].title, items }));
  }, [presets.data]);
  const selected: ReportPreset | undefined = presets.data?.find((preset) => preset.id === value);

  if (presets.isSuccess && presets.data.length === 0) {
    return (
      <Alert color="gray">
        <Group gap="xs" wrap="wrap">
          <Text size="sm">{T.noPresets}</Text>
          <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/reports" />}>
            {T.noPresetsLink}
          </Anchor>
        </Group>
      </Alert>
    );
  }

  return (
    <Stack gap={4}>
      <Select
        aria-label={T.preset}
        placeholder={T.presetPlaceholder}
        description={T.presetHint}
        inputWrapperOrder={['label', 'input', 'description', 'error']}
        data={data}
        searchable
        value={value}
        onChange={onChange}
        error={error}
      />
      {selected && (
        <Text size="sm" c="dimmed">
          {REPORT_MESSAGES.types[selected.reportType].title} · {presetParamsSummary(selected)}
        </Text>
      )}
    </Stack>
  );
}

/** Дни недели рядом `Chip` и быстрые «Будни» / «Каждый день». */
function WeekdaysField({
  value,
  error,
  onChange,
}: {
  value: string[];
  error: ReactNode;
  onChange: (weekdays: string[]) => void;
}) {
  return (
    <Stack gap={6}>
      <Group justify="space-between" gap="xs" wrap="wrap">
        <Text size="sm" fw={500}>
          {T.weekdays}
        </Text>
        <Group gap={4}>
          <Button size="compact-sm" variant="subtle" onClick={() => onChange([...WORKING_WEEKDAYS])}>
            {T.weekdaysWorking}
          </Button>
          <Button size="compact-sm" variant="subtle" onClick={() => onChange([...ALL_WEEKDAYS])}>
            {T.weekdaysAll}
          </Button>
        </Group>
      </Group>
      <Chip.Group multiple value={value} onChange={onChange}>
        <Group gap={6}>
          {ALL_WEEKDAYS.map((day, index) => (
            <Chip key={day} value={day}>
              {UI_MESSAGES.weekdays.short[index]}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
      {error && (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}
    </Stack>
  );
}
