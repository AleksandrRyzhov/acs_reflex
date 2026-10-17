import {
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  NumberInput,
  PasswordInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveMailSettingsSchema,
  sendTestMailSchema,
  type MailSecurity,
  type MailSettingsView,
  type SaveMailSettingsInput,
} from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { usePermission } from '../../hooks/usePermission';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { formatDateTime } from '../../lib/format';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { SectionCard } from '../common/SectionCard';
import { IconAlertTriangle, IconInfoCircle, IconMail } from '../icons';
import { ChannelDeliveryState } from './ChannelDeliveryState';

const T = UI_MESSAGES.notifications.mail;

/** Почтовые службы формы: у трёх — предустановки сервера, «Свой сервер» — всё вручную. */
const PROVIDERS = ['yandex', 'mailru', 'gmail', 'custom'] as const;
type MailProvider = (typeof PROVIDERS)[number];
type PresetProvider = Exclude<MailProvider, 'custom'>;

const SECURITY_LABELS: Record<MailSecurity, string> = {
  tls: T.securityTls,
  starttls: T.securityStarttls,
  none: T.securityNone,
};

/** Коды отказа входа SMTP: красный статус — «отказ входа», а не «нет связи». */
const AUTH_FAILED_CODES: ReadonlySet<unknown> = new Set([530, 534, 535]);

interface MailFormValues {
  provider: MailProvider;
  host: string;
  port: number | string;
  security: MailSecurity;
  allowSelfSigned: boolean;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
  maxPerHour: number | string;
  enabled: boolean;
}

/** Служба по сохранённому серверу; настроек ещё нет — Яндекс с его предустановкой. */
function providerOf(mail: MailSettingsView): MailProvider {
  if (!mail.configured) return 'yandex';
  const found = (Object.keys(T.presets) as PresetProvider[]).find((key) => T.presets[key].host === mail.host);
  return found ?? 'custom';
}

function initialValues(mail: MailSettingsView): MailFormValues {
  const provider = providerOf(mail);
  const preset = !mail.configured && provider !== 'custom' ? T.presets[provider] : null;
  return {
    provider,
    host: preset?.host ?? mail.host ?? '',
    port: preset?.port ?? mail.port,
    security: preset?.security ?? mail.security,
    allowSelfSigned: mail.allowSelfSigned,
    username: mail.username ?? '',
    password: '',
    fromAddress: mail.fromAddress ?? '',
    fromName: mail.fromName,
    maxPerHour: mail.maxPerHour,
    // Первое сохранение — сразу включённая почта: ради неё форму и заполняют.
    enabled: mail.configured ? mail.enabled : true,
  };
}

/**
 * Значения формы → тело `PUT /mail/settings`. Сохранённый пароль клиенту не
 * отдаётся: пустое поле — «не менять» (поле не передаётся). Самоподписанный
 * сертификат — только у своего сервера. Пустые числа — `NaN`: ошибка схемы на поле.
 */
function toDto(values: MailFormValues): SaveMailSettingsInput {
  return {
    host: values.host,
    port: typeof values.port === 'number' ? values.port : Number.NaN,
    security: values.security,
    allowSelfSigned: values.provider === 'custom' && values.allowSelfSigned,
    username: values.username,
    ...(values.password ? { password: values.password } : {}),
    fromAddress: values.fromAddress,
    fromName: values.fromName,
    maxPerHour: typeof values.maxPerHour === 'number' ? values.maxPerHour : Number.NaN,
    enabled: values.enabled,
  };
}

const validateSettings = zodFormValidator(saveMailSettingsSchema);

/** Статус почты бейджем справа в шапке карточки. */
export function MailStatusBadge({ mail }: { mail: MailSettingsView }) {
  switch (mail.status) {
    case 'ok':
      return (
        <Badge color="green" variant="dot" miw="max-content">
          {T.statusOk(mail.fromAddress)}
        </Badge>
      );
    case 'error':
      return (
        <Badge color="red" miw="max-content">
          {AUTH_FAILED_CODES.has(mail.lastErrorCode) ? T.statusAuthFailed : T.statusUnreachable}
        </Badge>
      );
    case 'keyMismatch':
      return (
        <Badge color="orange" miw="max-content">
          {T.statusKeyMismatch}
        </Badge>
      );
    case 'off':
      return (
        <Badge color="gray" miw="max-content">
          {T.statusOff}
        </Badge>
      );
  }
}

/** Вкладка «Почта» раздела «Рассылки» (шаг 171): SMTP-сервер, вход, отправитель, проверочное письмо. */
export function MailSettingsTab({ mail }: { mail: MailSettingsView }) {
  const queryClient = useQueryClient();
  const canManage = usePermission('notifications.manage');
  const [testOpened, setTestOpened] = useState(false);

  const form = useForm<MailFormValues>({
    initialValues: initialValues(mail),
    validate: (values) => validateSettings(toDto(values) as never),
  });
  const { values } = form;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.mail });
  };

  const save = useMutation({
    mutationFn: (dto: SaveMailSettingsInput) => notificationsApi.saveMail(saveMailSettingsSchema.parse(dto)),
    onSuccess: (view) => {
      refresh();
      notify.success(T.saved);
      // Пароль больше не показывается: поле снова пустое.
      form.setValues({ password: '', enabled: view.enabled });
      form.resetDirty();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const check = useMutation({
    mutationFn: () => notificationsApi.checkMail(),
    onSuccess: (view) => {
      refresh();
      if (view.status === 'ok') notify.success(T.checkOk);
      else notify.error(new Error(T.checkFailed(T.errorReason(view.lastErrorCode))));
    },
  });

  // Выбор службы заполняет сервер, порт и защиту; поля остаются редактируемыми.
  const changeProvider = (provider: MailProvider) => {
    if (provider === 'custom') {
      form.setFieldValue('provider', provider);
      return;
    }
    const preset = T.presets[provider];
    form.setValues({ provider, host: preset.host, port: preset.port, security: preset.security, allowSelfSigned: false });
  };

  // У почтовых служб адрес отправителя — тот же, что логин: пока он повторяет логин, идёт за ним.
  const changeUsername = (username: string) => {
    const follows = values.fromAddress.trim() === '' || values.fromAddress === values.username;
    form.setValues({ username, ...(follows ? { fromAddress: username } : {}) });
  };

  const showSelfSigned = values.provider === 'custom' || values.allowSelfSigned || Boolean(form.errors.allowSelfSigned);
  const testable = mail.configured && mail.enabled && mail.status !== 'keyMismatch';

  return (
    <Stack gap="lg" maw={720}>
      <SectionCard title={T.cardTitle} icon={<IconMail size={16} />} aside={<MailStatusBadge mail={mail} />}>
        <form onSubmit={form.onSubmit((formValues) => save.mutate(toDto(formValues)), revealFormErrors)}>
          <Stack gap="md">
            {mail.status === 'error' && (
              <Text size="sm" c="red">
                {T.errorReason(mail.lastErrorCode)}
              </Text>
            )}
            {mail.lastOkAt && (
              <Text size="sm" c="dimmed">
                {T.lastOkAt(formatDateTime(mail.lastOkAt))}
              </Text>
            )}

            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {T.provider}
              </Text>
              <SegmentedControl
                aria-label={T.provider}
                fullWidth
                disabled={!canManage}
                value={values.provider}
                onChange={(provider) => changeProvider(provider as MailProvider)}
                data={PROVIDERS.map((provider) => ({ value: provider, label: T.providers[provider] }))}
              />
            </Stack>

            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
              <TextInput
                label={T.host}
                placeholder={T.hostPlaceholder}
                autoComplete="off"
                withAsterisk
                disabled={!canManage}
                {...form.getInputProps('host')}
              />
              <NumberInput
                label={T.port}
                min={1}
                max={65535}
                allowDecimal={false}
                allowNegative={false}
                hideControls
                withAsterisk
                disabled={!canManage}
                {...form.getInputProps('port')}
              />
            </SimpleGrid>

            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {T.security}
              </Text>
              <SegmentedControl
                aria-label={T.security}
                disabled={!canManage}
                value={values.security}
                onChange={(security) => form.setFieldValue('security', security as MailSecurity)}
                data={(Object.keys(SECURITY_LABELS) as MailSecurity[]).map((security) => ({
                  value: security,
                  label: SECURITY_LABELS[security],
                }))}
              />
              {values.security === 'none' && (
                <Text size="xs" c="dimmed">
                  {T.securityNoneHint}
                </Text>
              )}
              {form.errors.security && (
                <Text size="xs" c="red">
                  {form.errors.security}
                </Text>
              )}
            </Stack>

            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
              <TextInput
                label={T.username}
                placeholder={T.usernamePlaceholder}
                description={T.usernameHint}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                autoComplete="off"
                disabled={!canManage}
                {...form.getInputProps('username')}
                onChange={(event) => changeUsername(event.currentTarget.value)}
              />
              <Stack gap={4}>
                <PasswordInput
                  label={mail.passwordSet ? T.passwordReplace : T.password}
                  description={mail.passwordSet ? T.passwordReplaceHint : T.passwordHint}
                  inputWrapperOrder={['label', 'input', 'description', 'error']}
                  autoComplete="new-password"
                  disabled={!canManage}
                  {...form.getInputProps('password')}
                />
                {mail.passwordSet && (
                  <Text size="xs" c="dimmed">
                    {T.passwordSet}
                  </Text>
                )}
              </Stack>
            </SimpleGrid>

            {values.provider !== 'custom' && (
              <Alert variant="light" color="gray" icon={<IconInfoCircle size={18} />} title={T.appPasswordTitle}>
                <Text size="sm">{T.appPasswordHowTo[values.provider]}</Text>
              </Alert>
            )}

            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
              <TextInput
                label={T.fromAddress}
                description={values.provider !== 'custom' ? T.fromAddressHint : undefined}
                inputWrapperOrder={['label', 'input', 'description', 'error']}
                placeholder={T.usernamePlaceholder}
                autoComplete="off"
                withAsterisk
                disabled={!canManage}
                {...form.getInputProps('fromAddress')}
              />
              <TextInput
                label={T.fromName}
                placeholder={T.fromNamePlaceholder}
                autoComplete="off"
                withAsterisk
                disabled={!canManage}
                {...form.getInputProps('fromName')}
              />
            </SimpleGrid>

            <NumberInput
              label={T.maxPerHour}
              description={T.maxPerHourHint}
              inputWrapperOrder={['label', 'input', 'description', 'error']}
              min={1}
              max={3600}
              allowDecimal={false}
              allowNegative={false}
              maw={240}
              disabled={!canManage}
              {...form.getInputProps('maxPerHour')}
            />

            {showSelfSigned && (
              <Stack gap="xs">
                <Switch
                  label={T.allowSelfSigned}
                  disabled={!canManage}
                  {...form.getInputProps('allowSelfSigned', { type: 'checkbox' })}
                />
                {values.allowSelfSigned && (
                  <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
                    {T.selfSignedWarning}
                  </Alert>
                )}
              </Stack>
            )}

            <Switch label={T.enabled} disabled={!canManage} {...form.getInputProps('enabled', { type: 'checkbox' })} />

            <Group gap="sm">
              <GatedButton permission="notifications.manage" type="submit" loading={save.isPending}>
                {UI_MESSAGES.common.save}
              </GatedButton>
              <GatedButton
                permission="notifications.manage"
                variant="default"
                disabled={!mail.configured}
                loading={check.isPending}
                onClick={() => check.mutate()}
              >
                {T.check}
              </GatedButton>
              <GatedButton
                permission="notifications.manage"
                variant="subtle"
                disabled={!testable}
                onClick={() => setTestOpened(true)}
              >
                {T.sendTest}
              </GatedButton>
            </Group>
          </Stack>
        </form>
        <ChannelDeliveryState channel="email" />
      </SectionCard>

      <TestMailModal opened={testOpened} defaultTo={mail.fromAddress ?? ''} onClose={() => setTestOpened(false)} />
    </Stack>
  );
}

/** Окно «Проверочное письмо»: адрес — по умолчанию адрес отправителя. */
function TestMailModal({ opened, defaultTo, onClose }: { opened: boolean; defaultTo: string; onClose: () => void }) {
  return (
    <Modal opened={opened} onClose={onClose} title={T.testTitle}>
      {/* Монтируется только открытым: адрес по умолчанию — из текущих настроек. */}
      {opened && <TestMailForm defaultTo={defaultTo} onDone={onClose} />}
    </Modal>
  );
}

function TestMailForm({ defaultTo, onDone }: { defaultTo: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const form = useForm({ initialValues: { to: defaultTo }, validate: zodFormValidator(sendTestMailSchema) });

  const send = useMutation({
    mutationFn: (to: string) => notificationsApi.testMail(to.trim()),
    onSuccess: (_result, to) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.mail });
      notify.success(T.testSent(to.trim()));
      onDone();
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => send.mutate(values.to), revealFormErrors)}>
      <Stack gap="md">
        <TextInput
          label={T.testTo}
          description={T.testHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          type="email"
          data-autofocus
          {...form.getInputProps('to')}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onDone}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={send.isPending}>
            {T.testSend}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
