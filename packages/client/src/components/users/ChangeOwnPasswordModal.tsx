import { Button, Group, Modal, PasswordInput, Stack } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, changeOwnPasswordSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/client';
import { usersApi } from '../../api/users';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { revealFormErrors } from '../../lib/forms';

interface ChangeOwnPasswordValues {
  currentPassword: string;
  password: string;
  passwordConfirm: string;
}

export interface ChangeOwnPasswordModalProps {
  opened: boolean;
  onClose: () => void;
}

/**
 * Смена своего пароля — из меню пользователя, любому оператору, с текущим
 * паролем. Чужой пароль меняет `ChangePasswordModal` на экране
 * «Пользователи» (право `users.update`), свой там не меняется: без текущего
 * пароля перехваченная сессия забрала бы учётку насовсем.
 */
export function ChangeOwnPasswordModal({ opened, onClose }: ChangeOwnPasswordModalProps) {
  const queryClient = useQueryClient();

  const form = useForm<ChangeOwnPasswordValues>({
    initialValues: { currentPassword: '', password: '', passwordConfirm: '' },
    validate: (values) => {
      const result = changeOwnPasswordSchema.safeParse({
        currentPassword: values.currentPassword,
        password: values.password,
      });
      const errors: Record<string, string> = {};

      if (!result.success) {
        for (const issue of result.error.issues) {
          errors[issue.path.join('.')] ??= issue.message;
        }
      }

      if (values.password !== values.passwordConfirm) {
        errors.passwordConfirm = UI_MESSAGES.users.passwordMismatch;
      }

      return errors;
    },
  });

  const close = () => {
    form.reset();
    onClose();
  };

  const submit = useMutation({
    mutationFn: (values: ChangeOwnPasswordValues) =>
      usersApi.changeOwnPassword({ currentPassword: values.currentPassword, password: values.password }),
    onSuccess: () => {
      // Остальные сессии закрыты сервером — список «Мои сессии» перечитывается.
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions.all });
      notify.success(UI_MESSAGES.users.ownPasswordChanged);
      close();
    },
    onError: (error) => {
      // Неверный текущий пароль и ошибки полей — у полей; остальное — нотификацией
      // (свой onError отключает общую из mutationCache).
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      notify.error(error);
    },
  });

  return (
    <Modal opened={opened} onClose={close} title={UI_MESSAGES.users.changeOwnPasswordTitle}>
      <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
        <Stack gap="md">
          <PasswordInput
            label={UI_MESSAGES.users.currentPassword}
            autoComplete="current-password"
            data-autofocus
            {...form.getInputProps('currentPassword')}
          />

          <PasswordInput
            label={UI_MESSAGES.users.newPassword}
            description={UI_MESSAGES.common.passwordHint}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />

          <PasswordInput
            label={UI_MESSAGES.common.passwordConfirm}
            autoComplete="new-password"
            {...form.getInputProps('passwordConfirm')}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={close}>
              {UI_MESSAGES.users.cancel}
            </Button>
            <Button type="submit" loading={submit.isPending}>
              {UI_MESSAGES.users.save}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
