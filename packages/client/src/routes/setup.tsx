import {
  Alert,
  Button,
  PasswordInput,
  Stack,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, type SetupDto, setupSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { ApiError, api } from '../api/client';
import { ACTIVATION_STATUS_KEY } from '../hooks/useActivationStatus';
import { notify } from '../lib/notify';
import { AuthLayout } from '../components/layout/AuthLayout';
import { rootRoute } from './root';
import { revealFormErrors } from '../lib/forms';

/**
 * Первоначальная настройка устройства, активированного на производстве.
 *
 * Лицензия уже внутри, поэтому ни ключа, ни кода оборудования здесь нет —
 * заказчику остаётся создать учётную запись администратора, подтвердив
 * право кодом с наклейки устройства (без кода администратором стал бы
 * первый, кто откроет адрес устройства в сети).
 */
function SetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const form = useForm<SetupDto>({
    initialValues: { setupCode: '', login: '', password: '', passwordConfirm: '' },
    validate: (values) => {
      const result = setupSchema.safeParse(values);
      if (result.success) return {};

      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        errors[issue.path.join('.')] ??= issue.message;
      }
      return errors;
    },
  });

  const setup = useMutation({
    mutationFn: (values: SetupDto) => api.post<void>('/activation/setup', values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ACTIVATION_STATUS_KEY });
      notify.success(UI_MESSAGES.setup.success);
      void navigate({ to: '/' });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      notify.error(error);
    },
  });

  return (
    <AuthLayout title={UI_MESSAGES.setup.title} subtitle={UI_MESSAGES.setup.subtitle} width={480}>
      <form onSubmit={form.onSubmit((values) => setup.mutate(values), revealFormErrors)}>
        <Stack gap="md">
          <Alert color="brand">
            {UI_MESSAGES.common.superadminNotice}
          </Alert>

          <TextInput
            label={UI_MESSAGES.setup.setupCode}
            description={UI_MESSAGES.setup.setupCodeHint}
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            ff="monospace"
            data-autofocus
            {...form.getInputProps('setupCode')}
          />

          <TextInput
            label={UI_MESSAGES.common.login}
            placeholder="admin"
            autoComplete="username"
            {...form.getInputProps('login')}
          />

          <PasswordInput
            label={UI_MESSAGES.common.password}
            description={UI_MESSAGES.common.passwordHint}
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />

          <PasswordInput
            label={UI_MESSAGES.common.passwordConfirm}
            autoComplete="new-password"
            {...form.getInputProps('passwordConfirm')}
          />

          <Button type="submit" size="md" loading={setup.isPending} fullWidth mt="xs">
            {UI_MESSAGES.setup.submit}
          </Button>
        </Stack>
      </form>
    </AuthLayout>
  );
}

export const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: SetupPage,
});
