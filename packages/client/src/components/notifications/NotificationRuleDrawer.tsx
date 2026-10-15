import {
  Alert,
  Badge,
  Button,
  Drawer,
  Fieldset,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useForm, type UseFormReturnType } from '@mantine/form';
import {
  formatErrorMessage,
  formatNotificationPreview,
  NOTIFICATION_MESSAGES,
  NOTIFICATION_RULE_MAX_OFFLINE_MINUTES,
  NOTIFICATION_TRIGGERS,
  notificationTriggersAllowPhoto,
  PERMISSION_CATALOG,
  saveNotificationRuleSchema,
  UI_MESSAGES,
  type NotificationRecipientItem,
  type NotificationRuleItem,
  type NotificationTrigger,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import { schedulesApi } from '../../api/schedules';
import { usePermission, usePermissions } from '../../hooks/usePermission';
import { applyServerFieldErrors } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { OptionCheckCards } from '../common/OptionCards';
import {
  IconBell,
  IconCalendar,
  IconCamera,
  IconMapPin,
  IconNote,
  IconSend,
  IconTelegram,
  IconWifiOff,
} from '../icons';
import {
  DepartmentPicker,
  DevicePicker,
  PersonaPicker,
  TerritoryPicker,
  useDepartmentOptions,
  useDeviceOptions,
  usePersonaNames,
  useTerritoryOptions,
} from '../pickers/ScopePickers';
import {
  formScope,
  incompatibleTrigger,
  initialRuleValues,
  kindTriggers,
  toRuleDto,
  TRIGGER_KINDS,
  validateRuleForm,
  type RuleFormValues,
  type TriggerKind,
} from './rule-form';

const T = UI_MESSAGES.notifications.rules;

export type RuleDrawerTarget = { mode: 'create' } | { mode: 'edit'; rule: NotificationRuleItem };

/** Редактор правила рассылки (шаг 165): шторка справа, правило собирается как фраза. */
export function NotificationRuleDrawer({ target, onClose }: { target: RuleDrawerTarget | null; onClose: () => void }) {
  const rule = target?.mode === 'edit' ? target.rule : null;
  return (
    <Drawer
      opened={target !== null}
      onClose={onClose}
      position="right"
      size="lg"
      title={
        <Stack gap={2}>
          <Text fw={600}>{rule?.name ?? T.drawerNew}</Text>
          <Text size="sm" c="dimmed">
            {T.drawerSubtitle}
          </Text>
        </Stack>
      }
    >
      {/* Монтируется только открытой: форма начинается с данных правила при каждом открытии. */}
      {target && <RuleForm key={rule?.id ?? 'new'} rule={rule} onDone={onClose} />}
    </Drawer>
  );
}

function RuleForm({ rule, onDone }: { rule: NotificationRuleItem | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const canManage = permissions.has('notifications.manage');
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<RuleFormValues>({
    initialValues: initialRuleValues(rule),
    validate: validateRuleForm,
  });
  const { values } = form;
  const scope = formScope(values);

  const save = useMutation({
    mutationFn: (dto: ReturnType<typeof toRuleDto>) => {
      const parsed = saveNotificationRuleSchema.parse(dto);
      return rule ? notificationsApi.updateRule(rule.id, parsed) : notificationsApi.createRule(parsed);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.rules });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(rule ? T.updated : T.created);
      onDone();
    },
    onError: (error) => {
      // Ошибки полей — на поля; остальное (нет права на событие, имя занято без поля) — плашкой в шторке.
      if (applyServerFieldErrors(form, error)) return;
      setServerError(error instanceof ApiError ? error.message : formatErrorMessage('common.internal'));
    },
  });

  const test = useMutation({
    mutationFn: (id: string) => notificationsApi.testRule(id),
    onSuccess: () => notify.success(T.testSent),
  });

  // Смена вида: события другого вида снимаются, фильтры сотрудников — если вид их не допускает.
  const changeKind = (kind: TriggerKind) => {
    const allowed = kindTriggers(kind);
    const triggers = values.triggers.filter((trigger) => allowed.includes(trigger));
    const peopleReset =
      formScope({ kind, triggers }) !== 'person' && (values.personaIds.length > 0 || values.departmentIds.length > 0);
    form.setValues({
      kind,
      triggers,
      ...(peopleReset ? { personaIds: [], departmentIds: [] } : {}),
    });
    if (peopleReset) notify.info(T.personFiltersReset);
  };

  const triggerDisabledReason = (trigger: NotificationTrigger): string | null => {
    const permission = NOTIFICATION_TRIGGERS[trigger].requiredPermission;
    if (!permissions.has(permission)) return T.needPermission(PERMISSION_CATALOG[permission].title);
    if (incompatibleTrigger(trigger, values.triggers)) return T.incompatible;
    return null;
  };

  const showOffline = values.triggers.includes('deviceOffline');
  const showPhoto = notificationTriggersAllowPhoto(values.triggers);

  return (
    <form
      onSubmit={form.onSubmit((formValues) => {
        setServerError(null);
        save.mutate(toRuleDto(formValues));
      })}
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

          <FormSection icon={<IconBell size={16} />} title={T.sectionWhat}>
            <SegmentedControl
              aria-label={T.kind}
              fullWidth
              value={values.kind}
              onChange={(kind) => changeKind(kind as TriggerKind)}
              data={TRIGGER_KINDS.map((kind) => ({
                value: kind,
                label: NOTIFICATION_MESSAGES.triggerGroups[Number(kind)]!.title,
              }))}
            />
            <OptionCheckCards
              value={values.triggers}
              options={kindTriggers(values.kind)}
              title={(trigger) => NOTIFICATION_MESSAGES.triggers[trigger].title}
              description={(trigger) => NOTIFICATION_MESSAGES.triggers[trigger].description}
              disabledReason={triggerDisabledReason}
              onChange={(triggers) => form.setFieldValue('triggers', triggers)}
              error={form.errors.triggers}
            />
          </FormSection>

          {(scope === 'person' || scope === 'place') && (
            <FormSection icon={<IconMapPin size={16} />} title={T.sectionScope}>
              {scope === 'person' && (
                <>
                  <PersonaPicker
                    label={T.personas}
                    placeholder={T.anyPlaceholder}
                    value={values.personaIds}
                    onChange={(ids) => form.setFieldValue('personaIds', ids)}
                  />
                  <DepartmentPicker
                    label={T.departments}
                    description={T.departmentsHint}
                    placeholder={T.anyPlaceholder}
                    value={values.departmentIds}
                    onChange={(ids) => form.setFieldValue('departmentIds', ids)}
                  />
                </>
              )}
              <DevicePicker
                label={T.devices}
                placeholder={T.anyPlaceholder}
                value={values.deviceIds}
                onChange={(ids) => form.setFieldValue('deviceIds', ids)}
              />
              <TerritoryPicker
                label={T.territories}
                description={T.territoriesHint}
                placeholder={T.anyPlaceholder}
                value={values.territoryIds}
                onChange={(ids) => form.setFieldValue('territoryIds', ids)}
              />
              <ScopeSummary rule={rule} values={values} withPeople={scope === 'person'} />
            </FormSection>
          )}

          <FormSection icon={<IconCalendar size={16} />} title={T.sectionWhen}>
            <WhenFields rule={rule} form={form} />
          </FormSection>

          {showOffline && (
            <FormSection icon={<IconWifiOff size={16} />} title={T.sectionOffline}>
              <NumberInput
                label={T.offlineMinutes}
                min={1}
                max={NOTIFICATION_RULE_MAX_OFFLINE_MINUTES}
                allowDecimal={false}
                allowNegative={false}
                maw={240}
                {...form.getInputProps('offlineMinutes')}
              />
            </FormSection>
          )}

          {showPhoto && (
            <FormSection icon={<IconCamera size={16} />} title={T.sectionPhoto}>
              <Switch label={T.attachPhoto} {...form.getInputProps('attachPhoto', { type: 'checkbox' })} />
              {values.attachPhoto && <Alert color="orange">{T.photoWarning}</Alert>}
            </FormSection>
          )}

          <FormSection icon={<IconSend size={16} />} title={T.sectionRecipients}>
            <RecipientsField rule={rule} form={form} />
          </FormSection>

          <FormSection icon={<IconTelegram size={16} />} title={T.sectionPreview}>
            <RulePreview rule={rule} values={values} />
          </FormSection>
        </Stack>
      </Fieldset>

      <Group className="rx-drawer-footer" justify="space-between" gap="xs">
        {rule ? (
          <TestButton
            dirty={form.isDirty()}
            loading={test.isPending}
            onClick={() => test.mutate(rule.id)}
          />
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

/** «Отправить тест» — только у сохранённого правила и без несохранённых правок: тест шлёт то, что на сервере. */
function TestButton({ dirty, loading, onClick }: { dirty: boolean; loading: boolean; onClick: () => void }) {
  const canManage = usePermission('notifications.manage');
  if (canManage && dirty) {
    return (
      <Tooltip label={T.testNeedsSave}>
        <span>
          <Button variant="subtle" disabled data-disabled>
            {T.sendTest}
          </Button>
        </span>
      </Tooltip>
    );
  }
  return (
    <GatedButton permission="notifications.manage" variant="subtle" loading={loading} onClick={onClick}>
      {T.sendTest}
    </GatedButton>
  );
}

type RuleFormApi = UseFormReturnType<RuleFormValues>;

/** «Всегда» / «Только по расписанию» + расписание доступа из справочника. */
function WhenFields({ rule, form }: { rule: NotificationRuleItem | null; form: RuleFormApi }) {
  const allowed = usePermission('schedules.view');
  const schedules = useQuery({ queryKey: queryKeys.schedules.all, queryFn: () => schedulesApi.list(), enabled: allowed });
  const options = useMemo(() => {
    const list = (schedules.data ?? []).map((schedule) => ({ value: schedule.id, label: schedule.name }));
    // Без права на справочник (или пока он грузится) — хотя бы расписание самого правила.
    const own = rule?.activeSchedule;
    if (own && !list.some((option) => option.value === own.id)) list.push({ value: own.id, label: own.name });
    return list;
  }, [schedules.data, rule]);

  return (
    <>
      <Radio.Group {...form.getInputProps('when')}>
        <Group gap="lg">
          <Radio value="always" label={T.whenAlways} />
          <Radio value="schedule" label={T.whenSchedule} />
        </Group>
      </Radio.Group>
      {form.values.when === 'schedule' && (
        <Select
          label={T.schedule}
          description={T.scheduleHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          placeholder={T.schedulePlaceholder}
          data={options}
          searchable
          {...form.getInputProps('activeScheduleId')}
        />
      )}
    </>
  );
}

const RECIPIENT_STATUS_COLOR: Record<NotificationRecipientItem['status'], string> = {
  active: 'green',
  pendingConfirm: 'orange',
  pendingLink: 'blue',
  unlinked: 'gray',
  blocked: 'red',
  left: 'red',
};

/** Получатели с бейджем статуса в опции; группа — подсказка, что сообщения увидят все. */
function RecipientsField({ rule, form }: { rule: NotificationRuleItem | null; form: RuleFormApi }) {
  const recipients = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  const byId = useMemo(() => {
    const map = new Map<string, { name: string; status: NotificationRecipientItem['status']; group: boolean }>();
    for (const recipient of rule?.recipients ?? []) {
      map.set(recipient.id, { name: recipient.name, status: recipient.status, group: false });
    }
    for (const recipient of recipients.data ?? []) {
      map.set(recipient.id, { name: recipient.name, status: recipient.status, group: recipient.telegramKind === 'group' });
    }
    return map;
  }, [recipients.data, rule]);
  const hasGroup = form.values.recipientIds.some((id) => byId.get(id)?.group);

  return (
    <MultiSelect
      aria-label={T.recipients}
      placeholder={form.values.recipientIds.length ? undefined : T.recipientsPlaceholder}
      data={[...byId.entries()].map(([value, recipient]) => ({ value, label: recipient.name }))}
      searchable
      description={hasGroup ? T.groupHint : undefined}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      renderOption={({ option }) => {
        const recipient = byId.get(option.value);
        return (
          <Group gap="xs" justify="space-between" wrap="nowrap" w="100%">
            <Text size="sm">{option.label}</Text>
            {recipient && (
              <Badge size="sm" color={RECIPIENT_STATUS_COLOR[recipient.status]} miw="max-content">
                {T.recipientStatus(recipient.status)}
              </Badge>
            )}
          </Group>
        );
      }}
      {...form.getInputProps('recipientIds')}
    />
  );
}

/** Имена выбранного: из справочников, а чего в них нет (нет права, скрыто) — из самого правила. */
function useScopeNames(rule: NotificationRuleItem | null, values: RuleFormValues) {
  const devices = useDeviceOptions();
  const departments = useDepartmentOptions();
  const territories = useTerritoryOptions();
  const personas = usePersonaNames(values.personaIds);

  const pick = (ids: readonly string[], options: readonly { value: string; label: string }[], own: readonly { id: string | number; name: string }[]) => {
    const labels = new Map<string, string>(own.map((item) => [String(item.id), item.name]));
    for (const option of options) labels.set(option.value, option.label);
    return ids.map((id) => labels.get(id) ?? id);
  };
  const ownPersonas = new Map((rule?.personas ?? []).map((persona) => [persona.id, persona.name]));

  return {
    devices: pick(values.deviceIds, devices.options, rule?.devices ?? []),
    departments: pick(values.departmentIds, departments.options, rule?.departments ?? []),
    territories: pick(values.territoryIds, territories.options, rule?.territories ?? []),
    // usePersonaNames отдаёт id, пока карточка не загрузилась (или нет права) — тогда имя из правила.
    personas: values.personaIds.map((id, index) => {
      const name = personas.names[index];
      return name && name !== id ? name : (ownPersonas.get(id) ?? id);
    }),
  };
}

/** Итог раздела «О ком и где» фразой. */
function ScopeSummary({ rule, values, withPeople }: { rule: NotificationRuleItem | null; values: RuleFormValues; withPeople: boolean }) {
  const names = useScopeNames(rule, values);
  return (
    <Text size="sm" c="dimmed">
      {T.scopeSummary({ withPeople, ...names })}
    </Text>
  );
}

/** Пример сообщения для первого выбранного события — без сервера, той же функцией, что у него. */
function RulePreview({ rule, values }: { rule: NotificationRuleItem | null; values: RuleFormValues }) {
  const names = useScopeNames(rule, values);
  // Момент примера — время открытия шторки: предпросмотр не тикает.
  const [at] = useState(() => new Date());
  const trigger = values.triggers[0];
  if (!trigger) {
    return (
      <Text size="sm" c="dimmed">
        {T.previewEmpty}
      </Text>
    );
  }
  const preview = formatNotificationPreview(trigger, {
    deviceName: names.devices[0] ?? null,
    at,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  return (
    <Stack gap={6}>
      <Paper className="rx-telegram-bubble">
        <Text size="sm" fw={700}>
          {preview.icon ? `${preview.icon} ${preview.title}` : preview.title}
        </Text>
        {preview.lines.map((line, index) => (
          <Text key={index} size="sm">
            {line}
          </Text>
        ))}
      </Paper>
      <Text size="xs" c="dimmed">
        {T.previewFor(NOTIFICATION_MESSAGES.triggers[trigger].title)}
      </Text>
    </Stack>
  );
}

/** Раздел формы: иконка и заголовок, поля под ними (как в форме сотрудника). */
function FormSection({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Stack gap="sm" className="rx-form-section">
      <Group gap={8} wrap="nowrap">
        <ThemeIcon variant="light" color="brand" size={26} radius="md">
          {icon}
        </ThemeIcon>
        <Text fw={600} size="sm">
          {title}
        </Text>
      </Group>
      {children}
    </Stack>
  );
}
