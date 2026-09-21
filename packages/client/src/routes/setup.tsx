import {
  Alert,
  Button,
  Card,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { type SetupDto, setupSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { ApiError, api } from '../api/client';
import { ACTIVATION_STATUS_KEY } from '../hooks/useActivationStatus';
import { notify } from '../lib/notify';
import { rootRoute } from './root';

/**
 * Первоначальная настройка устройства, активированного на производстве.
 *
 * Лицензия уже внутри, поэтому ни ключа, ни кода оборудования здесь нет —
 * заказчику остаётся только создать учётную запись администратора.
 */
function SetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const form = useForm<SetupDto>({
    initialValues: { login: '', password: '', passwordConfirm: '' },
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
      notify.success('Система настроена');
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
    <Stack gap="lg" maw={520} mx="auto" py="xl">
      <div>
        <Title order={2}>Настройка системы</Title>
        <Text c="dimmed" size="sm" mt={4}>
          Создайте учётную запись главного администратора — с неё начинается
          работа с системой.
        </Text>
      </div>

      <Card withBorder padding="md">
        <form onSubmit={form.onSubmit((values) => setup.mutate(values))}>
          <Stack gap="md">
            <Alert color="blue" variant="light">
              Эту учётную запись нельзя удалить или отключить, и она всегда имеет
              полные права. Пароль восстановить невозможно — сохраните его.
            </Alert>

            <TextInput
              label="Логин"
              placeholder="admin"
              autoComplete="username"
              data-autofocus
              {...form.getInputProps('login')}
            />

            <PasswordInput
              label="Пароль"
              description="6–15 символов, заглавная буква, цифра и спецсимвол"
              autoComplete="new-password"
              {...form.getInputProps('password')}
            />

            <PasswordInput
              label="Повторите пароль"
              autoComplete="new-password"
              {...form.getInputProps('passwordConfirm')}
            />

            <Button type="submit" loading={setup.isPending} fullWidth mt="xs">
              Начать работу
            </Button>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}

export const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: SetupPage,
});
