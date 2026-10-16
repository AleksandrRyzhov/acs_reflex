import { Alert, Button, PasswordInput, Stack, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, type LoginRequestDto, loginRequestSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authApi } from '../../api/auth';
import { ApiError } from '../../api/client';
import { csrfStorage } from '../../api/csrf';
import { CURRENT_USER_KEY } from '../../hooks/useCurrentUser';
import { revealFormErrors } from '../../lib/forms';

export interface LoginFormProps {
  onSuccess?: () => void;
}

export function LoginForm({ onSuccess }: LoginFormProps) {
  const queryClient = useQueryClient();

  const form = useForm<LoginRequestDto>({
    initialValues: { login: '', password: '' },
    validate: (values) => {
      // Та же схема, что и на сервере: правила не расходятся.
      const result = loginRequestSchema.safeParse(values);
      if (result.success) return {};

      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        errors[issue.path.join('.')] ??= issue.message;
      }
      return errors;
    },
  });

  const login = useMutation({
    mutationFn: (dto: LoginRequestDto) => authApi.login(dto),
    onSuccess: async (result) => {
      // sessionId в ответе нет — он уже лёг в httpOnly cookie на сервере
      // (см. AuthController.login). Клиенту нужен только csrfToken.
      csrfStorage.set(result.csrfToken);
      // resetQueries, а не invalidateQueries: инвалидация помечает запрос
      // устаревшим, но данные предыдущего пользователя (включая его
      // permissions) остаются в кэше видимыми, пока не придёт ответ на
      // рефетч — usePermissions в этом окне отдал бы чужие права. reset
      // сразу очищает кэш и переводит запрос в isPending.
      await queryClient.resetQueries({ queryKey: CURRENT_USER_KEY });
      onSuccess?.();
    },
    onError: (error) => {
      // Серверные ошибки полей подсвечиваем прямо в форме, а не общей
      // нотификацией — так понятнее, что делать (см. паттерн ActivationPage).
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      // Остальное — в Alert под полями (ниже): свой onError отключает общую
      // нотификацию mutationCache, а неверный пароль полей не подсвечивает.
    },
  });

  return (
    <form onSubmit={form.onSubmit((values) => login.mutate(values), revealFormErrors)}>
      <Stack gap="md">
        <TextInput
          label={UI_MESSAGES.common.login}
          placeholder="operator"
          autoComplete="username"
          data-autofocus
          {...form.getInputProps('login')}
        />

        <PasswordInput
          label={UI_MESSAGES.common.password}
          autoComplete="current-password"
          {...form.getInputProps('password')}
        />

        {login.isError && !(login.error instanceof ApiError && login.error.fieldErrors) && (
          <Alert color="red">{login.error.message}</Alert>
        )}

        <Button type="submit" size="md" loading={login.isPending} fullWidth mt="xs">
          {UI_MESSAGES.login.submit}
        </Button>
      </Stack>
    </form>
  );
}
