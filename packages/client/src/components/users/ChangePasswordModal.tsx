import { Button, Group, Modal, PasswordInput, Stack } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, changePasswordSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api/client';
import { USERS_KEY, usersApi } from '../../api/users';
import { notify } from '../../lib/notify';
import { revealFormErrors } from '../../lib/forms';

interface ChangePasswordValues {
  password: string;
  passwordConfirm: string;
}

export interface ChangePasswordModalProps {
  userId: string;
  opened: boolean;
  onClose: () => void;
}

/**
 * Смена пароля — отдельная модалка, не часть UserForm: сервер принимает
 * пароль отдельным эндпоинтом (см. шаг 32, задание), а поле «не менять»
 * в общей форме было бы источником ошибок.
 */
export function ChangePasswordModal({ userId, opened, onClose }: ChangePasswordModalProps) {
  const queryClient = useQueryClient();

  const form = useForm<ChangePasswordValues>({
    initialValues: { password: '', passwordConfirm: '' },
    validate: (values) => {
      const result = changePasswordSchema.safeParse({ password: values.password });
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

  const submit = useMutation({
    mutationFn: (values: ChangePasswordValues) =>
      usersApi.changePassword(userId, { password: values.password }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: USERS_KEY });
      notify.success(UI_MESSAGES.users.passwordChanged);
      form.reset();
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      // Свой onError отключает общую нотификацию mutationCache — иначе отказ
      // (например, права цели шире ваших) прошёл бы молча.
      notify.error(error);
    },
  });

  return (
    <Modal
      opened={opened}
      onClose={() => {
        form.reset();
        onClose();
      }}
      title={UI_MESSAGES.users.changePasswordTitle}
    >
      <form onSubmit={form.onSubmit((values) => submit.mutate(values), revealFormErrors)}>
        <Stack gap="md">
          <PasswordInput
            label={UI_MESSAGES.common.password}
            description={UI_MESSAGES.common.passwordHint}
            autoComplete="new-password"
            data-autofocus
            {...form.getInputProps('password')}
          />

          <PasswordInput
            label={UI_MESSAGES.common.passwordConfirm}
            autoComplete="new-password"
            {...form.getInputProps('passwordConfirm')}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={onClose}>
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
