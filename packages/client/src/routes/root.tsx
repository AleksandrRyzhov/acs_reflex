import { AppShell, Alert, Badge, Burger, Center, Group, Loader, Menu, Text, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { UI_MESSAGES, hardwareGraceMessage } from '@reflex/shared';
import { Outlet, createRootRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { authApi } from '../api/auth';
import { csrfStorage } from '../api/csrf';
import { DoorAlarmNotifier } from '../components/access-events/DoorAlarmNotifier';
import { ServerClockBanner } from '../components/devices/ServerClockBanner';
import { PermissionGate } from '../components/PermissionGate';
import { AppNavbar } from '../components/layout/AppNavbar';
import { notify } from '../lib/notify';
import { useSseStatus } from '../lib/sse/SseProvider';
import { useActivationStatus } from '../hooks/useActivationStatus';
import { CURRENT_USER_KEY, useCurrentUser } from '../hooks/useCurrentUser';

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
  const [navbarOpened, { toggle: toggleNavbar }] = useDisclosure();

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
        <Alert color="red" title={UI_MESSAGES.common.noConnection} maw={480}>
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

  // На /login шапки быть не должно (там ещё нет ни пользователя, ни его
  // сессий — показывать нечего). /activation и /setup, хоть тоже без
  // авторизации, держат собственную центрированную разметку внутри
  // AppShell.Main — им обёртка нужна как и раньше.
  if (location.pathname === '/login') {
    return <Outlet />;
  }

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !navbarOpened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            {isAuthenticated && (
              <Burger opened={navbarOpened} onClick={toggleNavbar} hiddenFrom="sm" size="sm" />
            )}
            <Text fw={600}>{UI_MESSAGES.common.appName}</Text>
          </Group>
          <Group gap="md">
            {status.data?.organization && (
              <Text size="sm" c="dimmed">
                {status.data.organization}
              </Text>
            )}
            {isAuthenticated && <SseStatusIndicator />}
            {isAuthenticated && <UserMenu displayName={currentUser.data.displayName} />}
          </Group>
        </Group>
      </AppShell.Header>

      {isAuthenticated && <AppNavbar />}

      <AppShell.Main>
        <DegradedBanner />
        {isAuthenticated && <ServerClockBanner />}
        {isAuthenticated && (
          <PermissionGate permission="accessEvents.view">
            <DoorAlarmNotifier />
          </PermissionGate>
        )}
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

/**
 * Индикатор состояния потока событий (шаг 41).
 *
 * Постоянно видимая зелёная точка была бы шумом — оператору важно
 * заметить именно отклонение от нормы, поэтому в обычном режиме
 * (`open`, а также `connecting` до первого подключения) индикатор
 * не показывается вовсе.
 */
function SseStatusIndicator() {
  const status = useSseStatus();

  if (status !== 'reconnecting') return null;

  return (
    <Badge color="orange" variant="light">
      {UI_MESSAGES.sse.reconnecting}
    </Badge>
  );
}

/** Меню текущего пользователя в шапке: переход к сессиям и выход. */
function UserMenu({ displayName }: { displayName: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const logout = useMutation({
    mutationFn: () => authApi.logout(),
    onSuccess: async () => {
      csrfStorage.clear();
      // resetQueries, а не invalidateQueries — см. комментарий в LoginForm:
      // иначе права вышедшего пользователя ненадолго остаются в кэше.
      await queryClient.resetQueries({ queryKey: CURRENT_USER_KEY });
      notify.info(UI_MESSAGES.header.loggedOut);
    },
  });

  return (
    <Menu position="bottom-end" withArrow>
      <Menu.Target>
        <UnstyledButton>
          <Text size="sm" fw={500}>
            {displayName}
          </Text>
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown>
        <Menu.Item onClick={() => void navigate({ to: '/sessions' })}>
          {UI_MESSAGES.header.mySessions}
        </Menu.Item>
        <Menu.Item onClick={() => logout.mutate()}>{UI_MESSAGES.header.logout}</Menu.Item>
      </Menu.Dropdown>
    </Menu>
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
    <Alert color="orange" title={UI_MESSAGES.header.hardwareChanged} mb="md">
      {hardwareGraceMessage(graceDaysLeft)}
    </Alert>
  );
}

export const rootRoute = createRootRoute({
  component: RootLayout,
});
