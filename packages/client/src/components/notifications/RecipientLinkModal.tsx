import { Alert, Button, CopyButton, Group, Loader, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  createEmailRecipientSchema,
  createTelegramRecipientSchema,
  type CreateTelegramRecipientDto,
  type NotificationChannel,
  type NotificationRecipientItem,
  type TelegramChatKind,
  type TelegramRecipientLinkResponse,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { notificationsApi } from '../../api/notifications';
import { useNow } from '../../hooks/useNow';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { OptionCards } from '../common/OptionCards';
import { QrCode } from '../common/QrCode';
import { IconAlertTriangle, IconCheck } from '../icons';
import { EmailCodeStep, type SentCode } from './EmailRecipientSteps';
import { useOperatorOptions } from './useOperatorOptions';

const T = UI_MESSAGES.notifications.linkModal;
const KINDS = ['private', 'group'] as const satisfies readonly TelegramChatKind[];
const CHANNELS = ['telegram', 'email'] as const satisfies readonly NotificationChannel[];

/** Что открыто: добавление получателя или новая ссылка существующему. */
export type RecipientLinkTarget = { mode: 'create' } | { mode: 'newLink'; recipient: NotificationRecipientItem };

export interface RecipientLinkModalProps {
  target: RecipientLinkTarget | null;
  onClose: () => void;
  /** Бот готов выдавать ссылки; почта — слать коды (шаг 171). Неготовый канал в окне неактивен. */
  botReady: boolean;
  mailReady: boolean;
}

/**
 * Окно «Добавить получателя» / «Новая ссылка» (шаг 161). Шаг 1 — канал (шаг 171),
 * имя и вид чата или адрес почты (у новой ссылки — только подтверждение). Почта:
 * шаг 2 — код из письма (`EmailCodeStep`). Telegram: шаг 2 — QR-код и ссылка с
 * обратным отсчётом. Дальше окно следит за получателем по ключу списка (его
 * обновляет SSE `notificationRecipient.linked`) и само показывает, кто
 * подключился, с кнопками «Подтвердить» / «Отклонить».
 */
export function RecipientLinkModal({ target, onClose, botReady, mailReady }: RecipientLinkModalProps) {
  const [issued, setIssued] = useState<TelegramRecipientLinkResponse | null>(null);
  const [sent, setSent] = useState<SentCode | null>(null);

  const close = () => {
    setIssued(null);
    setSent(null);
    onClose();
  };

  const title =
    target?.mode === 'newLink'
      ? T.newLinkTitle(target.recipient.name)
      : issued
        ? issued.recipient.name
        : sent
          ? UI_MESSAGES.notifications.mail.codeTitle(sent.recipient.name)
          : T.createTitle;

  return (
    <Modal opened={target !== null} onClose={close} title={title} size="lg">
      {target && !issued && !sent && target.mode === 'create' && (
        <CreateStep botReady={botReady} mailReady={mailReady} onIssued={setIssued} onSent={setSent} />
      )}
      {sent && <EmailCodeStep sent={sent} onResent={setSent} onClose={close} />}
      {target && !issued && target.mode === 'newLink' && (
        <NewLinkStep recipient={target.recipient} onIssued={setIssued} onCancel={close} />
      )}
      {issued && <LinkStep issued={issued} onReissued={setIssued} onClose={close} />}
    </Modal>
  );
}

interface CreateFormValues extends CreateTelegramRecipientDto {
  channel: NotificationChannel;
  email: string;
}

const validateTelegram = zodFormValidator(createTelegramRecipientSchema);
const validateEmail = zodFormValidator(createEmailRecipientSchema);

/** Шаг 1 добавления: канал, имя, вид чата или адрес почты, оператор. */
function CreateStep({
  botReady,
  mailReady,
  onIssued,
  onSent,
}: {
  botReady: boolean;
  mailReady: boolean;
  onIssued: (response: TelegramRecipientLinkResponse) => void;
  onSent: (sent: SentCode) => void;
}) {
  const queryClient = useQueryClient();
  const operators = useOperatorOptions();

  const form = useForm<CreateFormValues>({
    // Бот не готов — сразу почта: другой вариант всё равно неактивен.
    initialValues: { channel: botReady || !mailReady ? 'telegram' : 'email', name: '', kind: 'private', email: '', userId: null },
    validate: (values) =>
      values.channel === 'email'
        ? validateEmail({ name: values.name, email: values.email, userId: values.userId })
        : validateTelegram({ name: values.name, kind: values.kind, userId: values.userId }),
  });
  const isEmail = form.values.channel === 'email';

  const onError = (error: Error) => {
    if (!applyServerFieldErrors(form, error)) notify.error(error);
  };
  const created = () => void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });

  const createTelegram = useMutation({
    mutationFn: (dto: CreateTelegramRecipientDto) => notificationsApi.createTelegramRecipient(dto),
    onSuccess: (response) => {
      created();
      onIssued(response);
    },
    onError,
  });

  const createEmail = useMutation({
    mutationFn: (values: CreateFormValues) =>
      notificationsApi.createEmailRecipient({ name: values.name, email: values.email.trim(), userId: values.userId }),
    onSuccess: (recipient) => {
      created();
      onSent({ recipient, sentAt: Date.now() });
    },
    onError,
  });

  const channelDisabledReason = (channel: NotificationChannel): string | null => {
    if (channel === 'telegram' && !botReady) return UI_MESSAGES.notifications.recipients.botRequired;
    if (channel === 'email' && !mailReady) return UI_MESSAGES.notifications.recipients.mailRequired;
    return null;
  };

  return (
    <form
      onSubmit={form.onSubmit((values) =>
        values.channel === 'email'
          ? createEmail.mutate(values)
          : createTelegram.mutate({ name: values.name, kind: values.kind, userId: values.userId }), revealFormErrors,
      )}
    >
      <Stack gap="md">
        <OptionCards
          label={T.channel}
          value={form.values.channel}
          options={CHANNELS}
          title={(channel) => (channel === 'telegram' ? T.channelTelegramTitle : T.channelEmailTitle)}
          description={(channel) => (channel === 'telegram' ? T.channelTelegramDescription : T.channelEmailDescription)}
          disabledReason={channelDisabledReason}
          onChange={(channel) => {
            form.setFieldValue('channel', channel);
            form.clearErrors();
          }}
        />
        <TextInput
          label={T.name}
          placeholder={isEmail ? UI_MESSAGES.notifications.mail.namePlaceholder : T.namePlaceholder}
          data-autofocus
          withAsterisk
          {...form.getInputProps('name')}
        />
        {isEmail ? (
          <TextInput
            label={UI_MESSAGES.notifications.mail.email}
            placeholder={UI_MESSAGES.notifications.mail.emailPlaceholder}
            type="email"
            withAsterisk
            {...form.getInputProps('email')}
          />
        ) : (
          <OptionCards
            label={T.kind}
            value={form.values.kind}
            options={KINDS}
            title={(kind) => (kind === 'private' ? T.kindPrivateTitle : T.kindGroupTitle)}
            description={(kind) => (kind === 'private' ? T.kindPrivateDescription : T.kindGroupDescription)}
            onChange={(kind) => form.setFieldValue('kind', kind)}
          />
        )}
        {!isEmail && form.values.kind === 'group' && <GroupWarning />}
        {operators && (
          <Select
            label={T.user}
            description={T.userHint}
            placeholder={T.userPlaceholder}
            data={operators}
            clearable
            searchable
            inputWrapperOrder={['label', 'input', 'description', 'error']}
            {...form.getInputProps('userId')}
          />
        )}
        <Group justify="flex-end" mt="xs">
          <Button type="submit" loading={createTelegram.isPending || createEmail.isPending}>
            {isEmail ? UI_MESSAGES.notifications.mail.sendCode : T.createLink}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/** Шаг 1 новой ссылки: у получателя с чатом прежний чат будет отвязан — предупредить. */
function NewLinkStep({
  recipient,
  onIssued,
  onCancel,
}: {
  recipient: NotificationRecipientItem;
  onIssued: (response: TelegramRecipientLinkResponse) => void;
  onCancel: () => void;
}) {
  const issue = useIssueLink(onIssued);
  const hasChat = recipient.status !== 'unlinked' && recipient.status !== 'pendingLink';

  return (
    <Stack gap="md">
      {hasChat && (
        <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
          {T.newLinkWarning}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel}>
          {UI_MESSAGES.common.cancel}
        </Button>
        <Button loading={issue.isPending} onClick={() => issue.mutate(recipient.id)}>
          {T.issueLink}
        </Button>
      </Group>
    </Stack>
  );
}

function useIssueLink(onIssued: (response: TelegramRecipientLinkResponse) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => notificationsApi.issueTelegramLink(id),
    onSuccess: (response) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      onIssued(response);
    },
  });
}

/**
 * Получатель, за которым следит окно: строка списка, если она не старше ответа
 * выпуска ссылки (иначе — ответ: список ещё не перечитан и показал бы прежний
 * статус).
 */
function useWatchedRecipient(issued: TelegramRecipientLinkResponse): NotificationRecipientItem {
  const list = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  const fromList = list.data?.find((item) => item.id === issued.recipient.id);
  return fromList && fromList.updatedAt >= issued.recipient.updatedAt ? fromList : issued.recipient;
}

/** Шаг 2: QR-код, ссылка, отсчёт; затем — кто подключился и решение администратора. */
function LinkStep({
  issued,
  onReissued,
  onClose,
}: {
  issued: TelegramRecipientLinkResponse;
  onReissued: (response: TelegramRecipientLinkResponse) => void;
  onClose: () => void;
}) {
  const recipient = useWatchedRecipient(issued);
  const now = useNow(1000);
  const reissue = useIssueLink(onReissued);
  const decide = useDecision();

  const secondsLeft = Math.floor((new Date(issued.link.expiresAt).getTime() - now) / 1000);
  const isGroup = recipient.telegramKind === 'group';

  if (recipient.status === 'pendingConfirm') {
    return (
      <Stack gap="md">
        <Alert color="orange" title={T.connected(UI_MESSAGES.notifications.telegramChat(recipient.telegramTitle, recipient.telegramUsername))}>
          {isGroup && T.groupWarning}
        </Alert>
        <Group justify="flex-end">
          <Button
            variant="subtle"
            color="red"
            loading={decide.isPending && decide.variables?.action === 'reject'}
            // Отклонённому ссылка больше не нужна — окно закрывается.
            onClick={() => decide.mutate({ id: recipient.id, action: 'reject' }, { onSuccess: onClose })}
          >
            {UI_MESSAGES.notifications.recipients.reject}
          </Button>
          <Button
            loading={decide.isPending && decide.variables?.action === 'confirm'}
            onClick={() => decide.mutate({ id: recipient.id, action: 'confirm' })}
          >
            {UI_MESSAGES.notifications.recipients.confirm}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (recipient.status === 'active') {
    return (
      <Stack gap="md">
        <Alert color="green" icon={<IconCheck size={18} />}>
          {T.active}
        </Alert>
        <Group justify="flex-end">
          <Button onClick={onClose}>{T.done}</Button>
        </Group>
      </Stack>
    );
  }

  // Срок вышел, подключение отклонено или чат отключился — ссылка больше не действует.
  if (recipient.status !== 'pendingLink' || secondsLeft <= 0) {
    return (
      <Stack gap="md">
        <Alert color="gray" title={T.expired} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {T.close}
          </Button>
          <Button loading={reissue.isPending} onClick={() => reissue.mutate(recipient.id)}>
            {T.createNew}
          </Button>
        </Group>
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      <Group align="flex-start" gap="lg" wrap="wrap" justify="center">
        <QrCode value={issued.link.url} size={220} label={T.linkLabel} />
        <Stack gap="sm" style={{ flex: 1, minWidth: 220 }}>
          <Text size="sm">{isGroup ? T.instructionGroup : T.instructionPrivate}</Text>
          <Group gap={6} align="baseline">
            <Text size="sm" c="dimmed">
              {T.expiresIn}
            </Text>
            <Text size="lg" fw={600} className="rx-metric">
              {UI_MESSAGES.notifications.linkExpiresIn(secondsLeft)}
            </Text>
          </Group>
          <Group gap="xs" c="dimmed">
            <Loader size="xs" type="dots" />
            <Text size="sm" c="dimmed">
              {T.waiting}
            </Text>
          </Group>
        </Stack>
      </Group>
      <TextInput
        label={T.linkLabel}
        value={issued.link.url}
        readOnly
        onFocus={(event) => event.currentTarget.select()}
        rightSectionWidth={120}
        rightSection={
          <CopyButton value={issued.link.url}>
            {({ copied, copy }) => (
              <Button size="compact-sm" variant="subtle" onClick={copy}>
                {copied ? T.copied : T.copy}
              </Button>
            )}
          </CopyButton>
        }
      />
      {isGroup && <GroupWarning />}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {T.close}
        </Button>
      </Group>
    </Stack>
  );
}

function GroupWarning() {
  return (
    <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
      {T.groupWarning}
    </Alert>
  );
}

/** Подтвердить или отклонить подключение — и в окне, и в строке таблицы. */
export function useDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'confirm' | 'reject' }) =>
      action === 'confirm' ? notificationsApi.confirmTelegram(id) : notificationsApi.rejectTelegram(id),
    onSuccess: (_item, { action }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(action === 'confirm' ? UI_MESSAGES.notifications.recipients.confirmed : UI_MESSAGES.notifications.recipients.rejected);
    },
  });
}
