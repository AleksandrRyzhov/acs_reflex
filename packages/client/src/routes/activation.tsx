import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  CopyButton,
  Divider,
  Group,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { UI_MESSAGES, type ActivateDto, activateSchema } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { ApiError, api } from '../api/client';
import { ACTIVATION_STATUS_KEY, useActivationStatus } from '../hooks/useActivationStatus';
import { notify } from '../lib/notify';
import { rootRoute } from './root';

function ActivationPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useActivationStatus();

  const form = useForm<ActivateDto>({
    initialValues: { licenseKey: '', login: '', password: '', passwordConfirm: '' },
    validate: (values) => {
      const result = activateSchema.safeParse(values);
      if (result.success) return {};

      // Та же схема, что и на сервере: правила не разъезжаются.
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const field = issue.path.join('.');
        errors[field] ??= issue.message;
      }
      return errors;
    },
  });

  const activate = useMutation({
    mutationFn: (values: ActivateDto) => api.post<void>('/activation', values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ACTIVATION_STATUS_KEY });
      notify.success(UI_MESSAGES.activation.success);
      void navigate({ to: '/' });
    },
    onError: (error) => {
      // Серверные ошибки полей подсвечиваем прямо в форме,
      // остальные показываем нотификацией.
      if (error instanceof ApiError && error.fieldErrors) {
        form.setErrors(error.fieldErrors);
        return;
      }
      notify.error(error);
    },
  });

  const hwid = status.data?.hwid;

  return (
    <Stack gap="lg" maw={640} mx="auto" py="xl">
      <div>
        <Title order={2}>{UI_MESSAGES.activation.title}</Title>
        <Text c="dimmed" size="sm" mt={4}>
          {UI_MESSAGES.activation.subtitle}
        </Text>
      </div>

      {hwid && (
        <Card withBorder padding="md">
          <Stack gap="xs">
            <Group gap="xs">
              <Badge size="sm" variant="filled">
                {UI_MESSAGES.activation.stepOne}
              </Badge>
              <Text fw={500} size="sm">
                {UI_MESSAGES.activation.hwidTitle}
              </Text>
            </Group>
            <Text size="sm" c="dimmed">
              {UI_MESSAGES.activation.hwidHint}
            </Text>
            <Group gap="xs" align="flex-start" wrap="nowrap">
              <Code block style={{ flex: 1, wordBreak: 'break-all' }}>
                {hwid.display}
              </Code>
              <CopyButton value={hwid.display}>
                {({ copied, copy }) => (
                  <Button variant="light" size="xs" onClick={copy}>
                    {copied ? UI_MESSAGES.activation.copied : UI_MESSAGES.activation.copy}
                  </Button>
                )}
              </CopyButton>
            </Group>
          </Stack>
        </Card>
      )}

      <Card withBorder padding="md">
        <form onSubmit={form.onSubmit((values) => activate.mutate(values))}>
          <Stack gap="md">
            <Group gap="xs" mb={-4}>
              <Badge size="sm" variant="filled">
                {UI_MESSAGES.activation.stepTwo}
              </Badge>
              <Text fw={500} size="sm">
                {UI_MESSAGES.activation.licenseKeyTitle}
              </Text>
            </Group>

            <Textarea
              placeholder="eyJ2IjoxLCJpZCI6IkxJQy0yMDI2..."
              description={UI_MESSAGES.activation.licenseKeyHint}
              autosize
              minRows={3}
              maxRows={6}
              styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
              {...form.getInputProps('licenseKey')}
            />

            <Divider label={UI_MESSAGES.activation.superadminDivider} labelPosition="center" />

            <Alert color="blue" variant="light">
              {UI_MESSAGES.common.superadminNotice}
            </Alert>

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

            <Button type="submit" loading={activate.isPending} fullWidth mt="xs">
              {UI_MESSAGES.activation.submit}
            </Button>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}

export const activationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activation',
  component: ActivationPage,
});
