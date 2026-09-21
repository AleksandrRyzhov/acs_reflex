import { Alert, AppShell, Center, Group, Loader, Text } from '@mantine/core';
import { Outlet, createRootRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useActivationStatus } from '../hooks/useActivationStatus';

const ACTIVATION_PATH = '/activation';

/**
 * Корневой макет.
 *
 * Пока система не активирована, любой путь ведёт на страницу активации:
 * без лицензии сервер всё равно откажет в остальных запросах, и показывать
 * пустой интерфейс было бы только запутывающе.
 */
function RootLayout() {
  const status = useActivationStatus();
  const navigate = useNavigate();
  const location = useLocation();

  const onActivationPage = location.pathname === ACTIVATION_PATH;
  const needsActivation = status.data?.activated === false;

  useEffect(() => {
    if (needsActivation && !onActivationPage) {
      void navigate({ to: ACTIVATION_PATH, replace: true });
      return;
    }

    // Активированную систему возвращаем с формы активации на главную.
    if (status.data?.activated && onActivationPage) {
      void navigate({ to: '/', replace: true });
    }
  }, [needsActivation, onActivationPage, status.data?.activated, navigate]);

  if (status.isPending) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }

  if (status.isError) {
    return (
      <Center h="100vh" p="md">
        <Alert color="red" title="Нет связи с сервером" maw={480}>
          {status.error.message}
        </Alert>
      </Center>
    );
  }

  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Text fw={600}>Рефлекс</Text>
          {status.data?.organization && (
            <Text size="sm" c="dimmed">
              {status.data.organization}
            </Text>
          )}
        </Group>
      </AppShell.Header>

      <AppShell.Main>
        <DegradedBanner />
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

/**
 * Предупреждение о частичной замене оборудования.
 *
 * Система продолжает работать, но лицензия перестанет действовать
 * по истечении срока — о нём нужно сообщить заранее, пока есть время
 * запросить новый ключ.
 */
function DegradedBanner() {
  const status = useActivationStatus();

  if (!status.data?.degraded || status.data.graceDaysLeft === undefined) {
    return null;
  }

  const { graceDaysLeft } = status.data;

  return (
    <Alert color="orange" title="Обнаружена замена оборудования" mb="md">
      Система работает ещё {graceDaysLeft} {pluralizeDays(graceDaysLeft)}. Обратитесь
      к поставщику за новым лицензионным ключом.
    </Alert>
  );
}

function pluralizeDays(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дней';
  if (last === 1) return 'день';
  if (last >= 2 && last <= 4) return 'дня';
  return 'дней';
}

export const rootRoute = createRootRoute({
  component: RootLayout,
});
