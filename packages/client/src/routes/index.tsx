import { Alert, Badge, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { api } from '../api/client';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { rootRoute } from './root';

interface HealthResponse {
  status: 'ok';
  environment: string;
  uptimeSeconds: number;
}

/**
 * Временная стартовая страница.
 *
 * Проверяет сквозную связку: браузер → Vite-прокси → NestJS
 * и разбор ошибок API. Будет заменена на дашборд.
 */
function IndexPage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<HealthResponse>('/health'),
  });
  const currentUser = useCurrentUser();

  return (
    <Stack gap="md">
      <Title order={2}>
        {currentUser.data ? `Добро пожаловать, ${currentUser.data.displayName}!` : 'Система контроля доступа'}
      </Title>

      <Card withBorder padding="md">
        <Stack gap="sm">
          <Text fw={500}>Связь с сервером</Text>

          {health.isPending && (
            <Group gap="xs">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                Проверка…
              </Text>
            </Group>
          )}

          {health.isError && (
            <Alert color="red" title="Сервер недоступен">
              {health.error.message}
            </Alert>
          )}

          {health.isSuccess && (
            <Group gap="xs">
              <Badge color="green">Работает</Badge>
              <Text size="sm" c="dimmed">
                Окружение: {health.data.environment}, аптайм: {health.data.uptimeSeconds} с
              </Text>
            </Group>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: IndexPage,
});
