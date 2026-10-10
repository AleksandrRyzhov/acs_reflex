import { Alert, Badge, Card, Group, Loader, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { UI_MESSAGES, serverUptimeMessage, welcomeMessage } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, createRoute } from '@tanstack/react-router';
import { api } from '../api/client';
import { PageHeader } from '../components/common/PageHeader';
import { IconArrowRight } from '../components/icons';
import { NAV_SECTIONS } from '../components/layout/nav-items';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { usePermissions } from '../hooks/usePermission';
import { rootRoute } from '../routes/root';

interface HealthResponse {
  status: 'ok';
  environment: string;
  uptimeSeconds: number;
}

/**
 * Временная стартовая страница.
 *
 * Проверяет сквозную связку: браузер → Vite-прокси → NestJS
 * и разбор ошибок API. Будет заменена на дашборд; до тех пор —
 * плитки разделов, доступных оператору (тот же список, что в меню).
 */
function IndexPage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<HealthResponse>('/health'),
  });
  const currentUser = useCurrentUser();
  const permissions = usePermissions();
  const items = NAV_SECTIONS.flatMap((section) => section.items).filter((item) => permissions.has(item.permission));

  return (
    <Stack gap="xl">
      <PageHeader
        title={currentUser.data ? welcomeMessage(currentUser.data.displayName) : UI_MESSAGES.home.title}
        description={UI_MESSAGES.home.subtitle}
      />

      {items.length > 0 && (
        <Stack gap="sm">
          <Title order={3}>{UI_MESSAGES.home.sectionsTitle}</Title>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3, xl: 4 }} spacing="md">
            {items.map((item) => (
              <Card key={item.to} component={Link} to={item.to} className="rx-tile" padding="md">
                <ThemeIcon variant="light" size={40} radius="md">
                  <item.icon size={20} />
                </ThemeIcon>
                <Text fw={600}>{item.label}</Text>
                <IconArrowRight size={18} className="rx-tile-arrow" />
              </Card>
            ))}
          </SimpleGrid>
        </Stack>
      )}

      <Card padding="lg" maw={560}>
        <Stack gap="sm">
          <Text fw={600}>{UI_MESSAGES.home.serverStatus}</Text>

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
              <Badge color="green" variant="dot" size="lg">
                {UI_MESSAGES.home.working}
              </Badge>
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
