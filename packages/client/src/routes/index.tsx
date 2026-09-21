import { Alert, Badge, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { UI_MESSAGES, serverUptimeMessage, welcomeMessage } from '@reflex/shared';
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
        {currentUser.data ? welcomeMessage(currentUser.data.displayName) : UI_MESSAGES.home.title}
      </Title>

      <Card withBorder padding="md">
        <Stack gap="sm">
          <Text fw={500}>{UI_MESSAGES.home.serverStatus}</Text>

          {health.isPending && (
            <Group gap="xs">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {UI_MESSAGES.home.checking}
              </Text>
            </Group>
          )}

          {health.isError && (
            <Alert color="red" title={UI_MESSAGES.home.serverUnavailable}>
              {health.error.message}
            </Alert>
          )}

          {health.isSuccess && (
            <Group gap="xs">
              <Badge color="green">{UI_MESSAGES.home.working}</Badge>
              <Text size="sm" c="dimmed">
                {serverUptimeMessage(health.data.environment, health.data.uptimeSeconds)}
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
