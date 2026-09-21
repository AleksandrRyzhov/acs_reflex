import { Alert, AppShell, Center, Group, Loader, Text } from '@mantine/core';
import { Outlet, createRootRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useActivationStatus } from '../hooks/useActivationStatus';
import { useCurrentUser } from '../hooks/useCurrentUser';

/**
 * Экран, соответствующий этапу работы системы.
 *
 *  - activation — лицензии нет: ввод ключа (продажа ПО без оборудования);
 *  - setup — лицензия записана на производстве: создание администратора;
 *  - ready — обычный интерфейс.
 */
const STAGE_PATH = {
  activation: '/activation',
  setup: '/setup',
  ready: '/',
} as const;

/**
 * Корневой макет.
 *
 * Пока система не готова, любой путь ведёт на соответствующий экран:
 * сервер всё равно откажет в остальных запросах, и показывать пустой
 * интерфейс было бы только запутывающе.
 */
function RootLayout() {
  const status = useActivationStatus();
  const stage = status.data?.stage;
  const currentUser = useCurrentUser(stage === 'ready');
  const navigate = useNavigate();
  const location = useLocation();

  // currentUser.isError означает «сессии нет» (401) — это обычное
  // состояние для незалогиненного посетителя, не сбой (см. useCurrentUser).
  const isAuthenticated = currentUser.isSuccess;

  useEffect(() => {
    if (!stage) return;

    const onSetupScreen =
      location.pathname === STAGE_PATH.activation || location.pathname === STAGE_PATH.setup;

    if (stage !== 'ready') {
      const expectedPath = STAGE_PATH[stage];
      if (location.pathname !== expectedPath) {
        void navigate({ to: expectedPath, replace: true });
      }
      return;
    }

    // Настроенную систему уводим с экранов активации и настройки.
    if (onSetupScreen) {
      void navigate({ to: '/', replace: true });
      return;
    }

    // Состояние сессии ещё не пришло — рано решать, редиректить ли.
    if (currentUser.isPending) return;

    const onLoginScreen = location.pathname === '/login';

    if (!isAuthenticated && !onLoginScreen) {
      void navigate({ to: '/login', replace: true });
      return;
    }

    if (isAuthenticated && onLoginScreen) {
      void navigate({ to: '/', replace: true });
    }
  }, [stage, isAuthenticated, currentUser.isPending, location.pathname, navigate]);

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

  // Готовая система, но состояние сессии ещё не пришло: не показываем
  // ни форму входа, ни защищённый контент, пока не знаем точно.
  if (stage === 'ready' && currentUser.isPending) {
    return (
      <Center h="100vh">
        <Loader />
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
