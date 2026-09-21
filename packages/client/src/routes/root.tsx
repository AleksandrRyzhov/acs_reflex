import { AppShell, Group, Text } from '@mantine/core';
import { Outlet, createRootRoute } from '@tanstack/react-router';

/**
 * Корневой макет приложения.
 *
 * Навигация и сведения о пользователе появятся на шаге 26,
 * после реализации аутентификации.
 */
function RootLayout() {
  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Text fw={600}>Рефлекс</Text>
        </Group>
      </AppShell.Header>

      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

export const rootRoute = createRootRoute({
  component: RootLayout,
});
