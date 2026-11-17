import {
  Alert,
  Button,
  Divider,
  Drawer,
  Fieldset,
  Group,
  NumberInput,
  Paper,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useForm, type UseFormReturnType } from '@mantine/form';
import {
  EMAIL_ALWAYS_IMMEDIATE_TRIGGERS,
  formatErrorMessage,
  formatNotificationPreview,
  NOTIFICATION_EMAIL_DIGEST_MINUTES,
  NOTIFICATION_MESSAGES,
  NOTIFICATION_RULE_MAX_OFFLINE_MINUTES,
  NOTIFICATION_TRIGGERS,
  notificationTriggersAllowPhoto,
  PERMISSION_CATALOG,
  saveNotificationRuleSchema,
  UI_MESSAGES,
  type NotificationEmailDigestMinutes,
  type NotificationEmailMode,
  type NotificationRuleItem,
  type NotificationTrigger,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ApiError } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import { schedulesApi } from '../../api/schedules';
import { useFeature, useFeatures } from '../../hooks/useFeature';
import { usePermission, usePermissions } from '../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { OptionCheckCards } from '../common/OptionCards';
import {
  IconBell,
  IconCalendar,
  IconCamera,
  IconMail,
  IconMapPin,
  IconNote,
  IconSend,
  IconTelegram,
  IconWifiOff,
} from '../icons';
import {
  DepartmentPicker,
  DevicePicker,
  IntercomNumberPicker,
  PersonaPicker,
  TerritoryPicker,
  useDepartmentOptions,
  useDeviceOptions,
  usePersonaNames,
  useTerritoryOptions,
} from '../pickers/ScopePickers';
import {
  formEmailMode,
  formScope,
  hasIntercomTrigger,
  incompatibleTrigger,
  initialRuleValues,
  kindTriggers,
  offeredKindTriggers,
  offeredTriggerKinds,
  toRuleDto,
  validateRuleForm,
  type RuleFormValues,
  type TriggerKind,
} from './rule-form';
import type { RuleTemplate } from './rule-templates';
import { FormSection } from '../common/FormSection';
import { hasEmailRecipient, RecipientsSelect, useRecipientDirectory } from './RecipientsSelect';

const T = UI_MESSAGES.notifications.rules;
const NO_RECIPIENTS: NotificationRuleItem['recipients'] = [];
const NO_NUMBERS: NotificationRuleItem['numbers'] = [];
const NO_TRIGGERS: NotificationRuleItem['triggers'] = [];

export type RuleDrawerTarget =
  | { mode: 'create' }
  | { mode: 'edit'; rule: NotificationRuleItem }
  | { mode: 'template'; template: RuleTemplate };

/** Редактор правила рассылки (шаг 165): шторка справа, правило собирается как фраза. */
export function NotificationRuleDrawer({ target, onClose }: { target: RuleDrawerTarget | null; onClose: () => void }) {
  const rule = target?.mode === 'edit' ? target.rule : null;
  const template = target?.mode === 'template' ? target.template : null;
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
      {target && <RuleForm key={rule?.id ?? template?.key ?? 'new'} rule={rule} template={template} onDone={onClose} />}
    </Drawer>
  );
}

function RuleForm({
  rule,
  template,
  onDone,
}: {
  rule: NotificationRuleItem | null;
  template: RuleTemplate | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const features = useFeatures();
  const canManage = permissions.has('notifications.manage');
  const [serverError, setServerError] = useState<string | null>(null);
  // События сохранённого правила предлагаются всегда — и выключенной функции (ADR-0052): правило не теряет их.
  const kept = rule?.triggers ?? NO_TRIGGERS;

  const form = useForm<RuleFormValues>({
    initialValues: initialRuleValues(rule, template),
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

  const recipients = useRecipientDirectory(rule?.recipients ?? NO_RECIPIENTS);
  const withEmail = hasEmailRecipient(recipients, values.recipientIds);
  // Только почтовые получатели — предпросмотр сразу письмом; переключить можно всегда.
  const onlyEmail = withEmail && values.recipientIds.every((id) => recipients.get(id)?.channel === 'email');
  const [previewChannel, setPreviewChannel] = useState<PreviewChannel | null>(null);
  const preview = previewChannel ?? (onlyEmail ? 'email' : 'telegram');

  const showOffline = values.triggers.includes('deviceOffline');
  const showPhoto = notificationTriggersAllowPhoto(values.triggers);
  // Только вызовы: зона — где стоит терминал, а не откуда или куда прошёл.
  const intercomOnly = values.triggers.length > 0 && values.triggers.every((trigger) => hasIntercomTrigger([trigger]));

  return (
    <form
      onSubmit={form.onSubmit((formValues) => {
        setServerError(null);
        save.mutate(toRuleDto(formValues));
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

          <FormSection icon={<IconBell size={16} />} title={T.sectionWhat}>
            <SegmentedControl
              aria-label={T.kind}
              fullWidth
              value={values.kind}
              onChange={(kind) => changeKind(kind as TriggerKind)}
              data={offeredTriggerKinds(features, kept).map((kind) => ({
                value: kind,
                label: NOTIFICATION_MESSAGES.triggerGroups[Number(kind)]!.title,
              }))}
            />
            <OptionCheckCards
              value={values.triggers}
              options={offeredKindTriggers(values.kind, features, kept)}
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
                description={intercomOnly ? T.territoriesCallHint : T.territoriesHint}
                placeholder={T.anyPlaceholder}
                value={values.territoryIds}
                onChange={(ids) => form.setFieldValue('territoryIds', ids)}
              />
              {hasIntercomTrigger(values.triggers) && (
                <IntercomNumberPicker
                  label={T.numbers}
                  description={T.numbersHint}
                  placeholder={T.anyPlaceholder}
                  own={rule?.numbers ?? NO_NUMBERS}
                  value={values.numberIds}
                  onChange={(ids) => form.setFieldValue('numberIds', ids)}
                />
              )}
              <ScopeSummary rule={rule} values={values} withPeople={scope === 'person'} territoryOfDevice={intercomOnly} />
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
            <RecipientsSelect
              label={T.recipients}
              placeholder={T.recipientsPlaceholder}
              own={rule?.recipients ?? NO_RECIPIENTS}
              value={values.recipientIds}
              onChange={(ids) => form.setFieldValue('recipientIds', ids)}
              error={form.errors.recipientIds}
            />
          </FormSection>

          {withEmail && (
            <FormSection icon={<IconMail size={16} />} title={T.emailMode.title}>
              <EmailModeFields form={form} />
            </FormSection>
          )}

          <FormSection
            icon={preview === 'email' ? <IconMail size={16} /> : <IconTelegram size={16} />}
            title={T.sectionPreview}
          >
            <SegmentedControl
              aria-label={T.previewChannel}
              value={preview}
              onChange={(channel) => setPreviewChannel(channel as PreviewChannel)}
              data={[
                { value: 'telegram', label: T.previewTelegram },
                { value: 'email', label: T.previewEmail },
              ]}
              maw={280}
            />
            <RulePreview rule={rule} values={values} channel={preview} />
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
type PreviewChannel = 'telegram' | 'email';

/**
 * Блок «Письма» (шаг 171): сразу или сводкой раз в 5 / 15 / 60 минут. Пока не
 * выбрано — по событиям правила, как решит сервер.
 */
function EmailModeFields({ form }: { form: RuleFormApi }) {
  const mode = formEmailMode(form.values);
  const intercom = useFeature('intercom');
  const alwaysImmediate = form.values.triggers.some((trigger) => EMAIL_ALWAYS_IMMEDIATE_TRIGGERS.has(trigger));
  return (
    <>
      <Group gap="md" align="flex-end" wrap="wrap">
        <SegmentedControl
          aria-label={T.emailMode.title}
          value={mode}
          onChange={(value) => form.setFieldValue('emailMode', value as NotificationEmailMode)}
          data={[
            { value: 'immediate', label: T.emailMode.immediate },
            { value: 'digest', label: T.emailMode.digest },
          ]}
        />
        {mode === 'digest' && (
          <Select
            aria-label={T.emailMode.every}
            value={String(form.values.emailDigestMinutes)}
            onChange={(value) =>
              value && form.setFieldValue('emailDigestMinutes', Number(value) as NotificationEmailDigestMinutes)
            }
            data={NOTIFICATION_EMAIL_DIGEST_MINUTES.map((minutes) => ({
              value: String(minutes),
              label: T.emailMode.everyMinutes(minutes),
            }))}
            allowDeselect={false}
            maw={200}
          />
        )}
      </Group>
      <Text size="sm" c="dimmed">
        {mode === 'digest' ? T.emailMode.digestHint : T.emailMode.immediateHint}
      </Text>
      {(mode === 'digest' || alwaysImmediate) && (
        <Text size="sm" c="dimmed">
          {intercom ? T.emailMode.alwaysImmediateHint : T.emailMode.alwaysImmediateHintNoIntercom}
        </Text>
      )}
    </>
  );
}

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
function ScopeSummary({
  rule,
  values,
  withPeople,
  territoryOfDevice,
}: {
  rule: NotificationRuleItem | null;
  values: RuleFormValues;
  withPeople: boolean;
  territoryOfDevice: boolean;
}) {
  const names = useScopeNames(rule, values);
  return (
    <Text size="sm" c="dimmed">
      {T.scopeSummary({ withPeople, territoryOfDevice, ...names })}
    </Text>
  );
}

/**
 * Пример сообщения для первого выбранного события — без сервера, той же функцией,
 * что у него. Письмо (шаг 171) — тема и тело простым текстом, без HTML письма.
 */
function RulePreview({
  rule,
  values,
  channel,
}: {
  rule: NotificationRuleItem | null;
  values: RuleFormValues;
  channel: PreviewChannel;
}) {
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
    ...(typeof values.offlineMinutes === 'number' && { offlineMinutes: values.offlineMinutes }),
  });
  const headline = preview.icon ? `${preview.icon} ${preview.title}` : preview.title;
  if (channel === 'email') {
    return (
      <Stack gap={6}>
        <Paper withBorder p="md">
          <Stack gap="xs">
            <Text size="sm">
              <Text span size="sm" c="dimmed">
                {T.previewSubject}:{' '}
              </Text>
              <Text span size="sm" fw={600}>
                {headline}
              </Text>
            </Text>
            <Divider />
            <Stack gap={4}>
              <Text size="md" fw={600}>
                {headline}
              </Text>
              {preview.lines.map((line, index) => (
                <Text key={index} size="sm">
                  {line}
                </Text>
              ))}
              <Text size="xs" c="dimmed" pt="xs">
                {NOTIFICATION_MESSAGES.mail.footer}
              </Text>
            </Stack>
          </Stack>
        </Paper>
        <Text size="xs" c="dimmed">
          {T.previewFor(NOTIFICATION_MESSAGES.triggers[trigger].title)}
        </Text>
      </Stack>
    );
  }
  return (
    <Stack gap={6}>
      <Paper className="rx-telegram-bubble">
        <Text size="sm" fw={700}>
          {headline}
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

