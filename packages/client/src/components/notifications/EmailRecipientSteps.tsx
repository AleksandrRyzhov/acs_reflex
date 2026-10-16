import { Alert, Button, Group, Modal, PinInput, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  EMAIL_CODE_LENGTH,
  EMAIL_CODE_MAX_ATTEMPTS,
  UI_MESSAGES,
  changeRecipientEmailSchema,
  type NotificationRecipientItem,
} from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { notificationsApi } from '../../api/notifications';
import { useNow } from '../../hooks/useNow';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../lib/forms';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { IconCheck, IconMail } from '../icons';

const T = UI_MESSAGES.notifications.mail;

/** Новый код можно просить не чаще раза в минуту — так же считает сервер (шаг 170). */
const RESEND_AFTER_MS = 60_000;

/** Код отправлен: кому и когда (для отсчёта «Отправить ещё раз»). */
export interface SentCode {
  recipient: NotificationRecipientItem;
  sentAt: number;
}

/**
 * Получатель, за которым следит окно: строка списка, если она не старше
 * известного окну (иначе — известное: список ещё не перечитан).
 */
function useWatchedRecipient(known: NotificationRecipientItem): NotificationRecipientItem {
  const list = useQuery({ queryKey: queryKeys.notifications.recipients, queryFn: notificationsApi.recipients });
  const fromList = list.data?.find((item) => item.id === known.id);
  return fromList && fromList.updatedAt >= known.updatedAt ? fromList : known;
}

/**
 * Шаг «Код из письма» (шаг 171): адрес маской, поле из 6 цифр, «Подтвердить»
 * и «Отправить ещё раз» с отсчётом 60 с. Ошибки сервера — под полем.
 */
export function EmailCodeStep({ sent, onResent, onClose }: { sent: SentCode; onResent: (sent: SentCode) => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const recipient = useWatchedRecipient(sent.recipient);
  const now = useNow(1000);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const verify = useMutation({
    mutationFn: () => notificationsApi.verifyEmail(recipient.id, code),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(UI_MESSAGES.notifications.recipients.confirmed);
    },
    onError: (failure) => {
      const fieldError = failure instanceof ApiError ? failure.fieldErrors?.code : undefined;
      if (fieldError) {
        setError(fieldError);
        setCode('');
      } else notify.error(failure);
    },
  });

  const resend = useMutation({
    mutationFn: () => notificationsApi.sendEmailCode(recipient.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      notify.success(T.codeResent);
      setError(null);
      setCode('');
      onResent({ recipient, sentAt: Date.now() });
    },
  });

  if (recipient.status === 'active') {
    return (
      <Stack gap="md">
        <Alert color="green" icon={<IconCheck size={18} />}>
          {T.verified}
        </Alert>
        <Group justify="flex-end">
          <Button onClick={onClose}>{UI_MESSAGES.notifications.linkModal.done}</Button>
        </Group>
      </Stack>
    );
  }

  const resendIn = Math.ceil((sent.sentAt + RESEND_AFTER_MS - now) / 1000);
  const attemptsLeft = recipient.codeAttemptsLeft;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (code.length === EMAIL_CODE_LENGTH) verify.mutate();
      }}
    >
      <Stack gap="md">
        <Alert color="blue" icon={<IconMail size={18} />}>
          {T.codeSentTo(T.maskEmail(recipient.email ?? ''))}
        </Alert>
        <Stack gap={6} align="center">
          <Text size="sm" fw={500}>
            {T.code}
          </Text>
          <PinInput
            length={EMAIL_CODE_LENGTH}
            type="number"
            oneTimeCode
            size="md"
            aria-label={T.code}
            value={code}
            error={error !== null}
            onChange={(value) => {
              setCode(value);
              if (error) setError(null);
            }}
            data-autofocus
          />
          {error ? (
            <Text size="sm" c="red" ta="center">
              {error}
            </Text>
          ) : (
            attemptsLeft !== null &&
            attemptsLeft < EMAIL_CODE_MAX_ATTEMPTS && (
              <Text size="sm" c="dimmed" ta="center">
                {T.attemptsLeft(attemptsLeft)}
              </Text>
            )
          )}
        </Stack>
        <Text size="sm" c="dimmed">
          {T.codeHint}
        </Text>
        <Group justify="space-between" gap="xs">
          <Button
            variant="subtle"
            disabled={resendIn > 0}
            loading={resend.isPending}
            onClick={() => resend.mutate()}
          >
            {resendIn > 0 ? T.resendIn(resendIn) : T.resend}
          </Button>
          <Button type="submit" disabled={code.length !== EMAIL_CODE_LENGTH} loading={verify.isPending}>
            {T.verify}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/** Что открыто из меню строки получателя-почты. */
export type EmailRecipientTarget =
  | { mode: 'changeEmail'; recipient: NotificationRecipientItem }
  | { mode: 'code'; sent: SentCode };

/** Окно «Сменить адрес» / «Код подтверждения» получателя-почты (меню «⋯» строки). */
export function EmailRecipientModal({ target, onClose }: { target: EmailRecipientTarget | null; onClose: () => void }) {
  const [sent, setSent] = useState<SentCode | null>(null);
  const current = sent ?? (target?.mode === 'code' ? target.sent : null);
  const name = target ? (target.mode === 'code' ? target.sent.recipient.name : target.recipient.name) : '';

  const close = () => {
    setSent(null);
    onClose();
  };

  return (
    <Modal
      opened={target !== null}
      onClose={close}
      title={current ? T.codeTitle(name) : T.changeEmailTitle(name)}
    >
      {current && <EmailCodeStep sent={current} onResent={setSent} onClose={close} />}
      {!current && target?.mode === 'changeEmail' && (
        <ChangeEmailStep recipient={target.recipient} onSent={setSent} onUnchanged={close} onCancel={close} />
      )}
    </Modal>
  );
}

function ChangeEmailStep({
  recipient,
  onSent,
  onUnchanged,
  onCancel,
}: {
  recipient: NotificationRecipientItem;
  onSent: (sent: SentCode) => void;
  onUnchanged: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useForm({
    initialValues: { email: recipient.email ?? '' },
    validate: zodFormValidator(changeRecipientEmailSchema),
  });

  const change = useMutation({
    mutationFn: (email: string) => notificationsApi.changeEmail(recipient.id, email),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications.recipients });
      // Тот же адрес сервер не меняет и кода не шлёт.
      if (updated.updatedAt === recipient.updatedAt) onUnchanged();
      else onSent({ recipient: updated, sentAt: Date.now() });
    },
    onError: (error) => {
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => change.mutate(values.email.trim()), revealFormErrors)}>
      <Stack gap="md">
        <TextInput
          label={T.newEmail}
          description={T.changeEmailHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          type="email"
          data-autofocus
          {...form.getInputProps('email')}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {UI_MESSAGES.common.cancel}
          </Button>
          <Button type="submit" loading={change.isPending}>
            {T.sendCode}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
