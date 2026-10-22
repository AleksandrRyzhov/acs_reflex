import {
  AppShell,
  Alert,
  Avatar,
  Badge,
  Burger,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { DOOR_ALARM_SECTIONS, PHOTO_REJECTION_SECTIONS, UI_MESSAGES, hardwareGraceMessage } from '@reflex/shared';
import { Outlet, createRootRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { authApi } from '../api/auth';
import { csrfStorage } from '../api/csrf';
import { DoorAlarmNotifier } from '../components/journal/DoorAlarmNotifier';
import { PhotoRejectionNotifier } from '../components/personas/PhotoRejectionNotifier';
import { ServerClockBanner } from '../components/devices/ServerClockBanner';
import { PermissionGate } from '../components/PermissionGate';
import { IconDeviceLaptop, IconKey, IconLogout, IconSelector, IconWifiOff } from '../components/icons';
import { ChangeOwnPasswordModal } from '../components/users/ChangeOwnPasswordModal';
import { LicenseReplaceModal } from '../components/license/LicenseReplaceModal';
import { AlarmSoundToggle } from '../components/layout/AlarmSoundToggle';
import { AppNavbar } from '../components/layout/AppNavbar';
import { LiveNotices } from '../components/layout/LiveNotices';
import { ClockSkewBanner } from '../components/layout/ClockSkewBanner';
import { ColorSchemeMenu } from '../components/layout/ColorSchemeMenu';
import { notify } from '../lib/notify';
import { useLiveSection } from '../lib/live/current-section';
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
  // Лицензия не подходит, а администратора нет: тот же экран — с одним полем ключа.
  relicense: '/activation',
  setup: '/setup',
  ready: '/',
} as const;

/**
 * Проверка документа (шаг 144) — без входа: по QR-коду её открывает кто
 * угодно. Ни редиректа на вход, ни каркаса — своя разметка AuthLayout.
 */
function isPublicPath(pathname: string): boolean {
  return pathname === '/verify' || pathname.startsWith('/verify/');
}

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
  const [navbarOpened, { toggle: toggleNavbar, close: closeNavbar }] = useDisclosure();

  // currentUser.isError означает «сессии нет» (401) — это обычное
  // состояние для незалогиненного посетителя, не сбой (см. useCurrentUser).
  const isAuthenticated = currentUser.isSuccess;
  // Раздел открытой вкладки (ADR-0036): тревоги, отказы фото и выключатель
  // звука — только на своих вкладках, а не на любом экране.
  const section = useLiveSection();
  const alarmsHere = section !== null && DOOR_ALARM_SECTIONS.includes(section);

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

    if (!isAuthenticated && !onLoginScreen && !isPublicPath(location.pathname)) {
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

  // Экраны до входа (вход, активация, первичная настройка) и проверка документа — без каркаса:
  // ни меню, ни пользователя ещё нет, у них своя разметка AuthLayout.
  if (
    location.pathname === '/login' ||
    location.pathname === STAGE_PATH.activation ||
    location.pathname === STAGE_PATH.setup ||
    isPublicPath(location.pathname)
  ) {
    return <Outlet />;
  }

  return (
    <AppShell
      layout="alt"
      header={{ height: 60 }}
      navbar={{ width: 260, breakpoint: 'sm', collapsed: { mobile: !navbarOpened } }}
      padding={{ base: 'md', md: 'xl' }}
    >
      <AppShell.Header className="rx-header">
        <Group h="100%" px={{ base: 'md', md: 'xl' }} justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            {isAuthenticated && (
              <Burger
                opened={navbarOpened}
                onClick={toggleNavbar}
                hiddenFrom="sm"
                size="sm"
                aria-label={UI_MESSAGES.header.toggleNavigation}
              />
            )}
          </Group>
          <Group gap="xs" wrap="nowrap">
            {isAuthenticated && <SseStatusIndicator />}
            {isAuthenticated && alarmsHere && (
              <PermissionGate permission={section === 'photoControl' ? 'photoControl.view' : 'journal.view'}>
                <AlarmSoundToggle />
              </PermissionGate>
            )}
            <ColorSchemeMenu />
            {isAuthenticated && (
              <UserMenu displayName={currentUser.data.displayName} login={currentUser.data.login} />
            )}
          </Group>
        </Group>
      </AppShell.Header>

      {isAuthenticated && <AppNavbar onNavigate={closeNavbar} />}

      <AppShell.Main>
        <div className="rx-page">
          <DegradedBanner />
          {isAuthenticated && <RestrictedBanner />}
          {isAuthenticated && <ServerClockBanner />}
          {isAuthenticated && <ClockSkewBanner />}
          {isAuthenticated && <LiveNotices meId={currentUser.data.id} />}
          {/* На «Фотоконтроле» тревога — рамкой у окна двери, а не уведомлением (шаг 198). */}
          {isAuthenticated && alarmsHere && section !== 'photoControl' && (
            <PermissionGate permission="journal.view">
              <DoorAlarmNotifier />
            </PermissionGate>
          )}
          {/* Терминал не принял фото — в разделе сотрудников. */}
          {isAuthenticated && section !== null && PHOTO_REJECTION_SECTIONS.includes(section) && (
            <PermissionGate permission="personas.view">
              <PhotoRejectionNotifier />
            </PermissionGate>
          )}
          <Outlet />
        </div>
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
    <Tooltip label={UI_MESSAGES.sse.reconnecting}>
      <Badge color="orange" variant="light" size="lg" leftSection={<IconWifiOff size={14} />}>
        <Text span size="xs" fw={600} visibleFrom="md">
          {UI_MESSAGES.sse.reconnecting}
        </Text>
      </Badge>
    </Tooltip>
  );
}

/** Меню текущего пользователя в шапке: сессии, смена своего пароля и выход. */
function UserMenu({ displayName, login }: { displayName: string; login: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [passwordOpened, { open: openPassword, close: closePassword }] = useDisclosure();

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
    <>
    <ChangeOwnPasswordModal opened={passwordOpened} onClose={closePassword} />
    <Menu position="bottom-end" width={240}>
      <Menu.Target>
        <UnstyledButton className="rx-user-button" aria-label={UI_MESSAGES.header.userMenu}>
          <Avatar name={displayName} color="initials" size={32} radius="xl" />
          <Text size="sm" fw={600} visibleFrom="sm" maw={180} truncate>
            {displayName}
          </Text>
          <IconSelector size={14} style={{ color: 'var(--rx-text-subtle)' }} />
        </UnstyledButton>
      </Menu.Target>

      <Menu.Dropdown>
        <Group gap="sm" px="sm" py={8} wrap="nowrap">
          <Avatar name={displayName} color="initials" size={36} radius="xl" />
          <div style={{ minWidth: 0 }}>
            <Text size="sm" fw={600} truncate>
              {displayName}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {login}
            </Text>
          </div>
        </Group>
        <Menu.Divider />
        <Menu.Item leftSection={<IconDeviceLaptop size={16} />} onClick={() => void navigate({ to: '/sessions' })}>
          {UI_MESSAGES.header.mySessions}
        </Menu.Item>
        <Menu.Item leftSection={<IconKey size={16} />} onClick={openPassword}>
          {UI_MESSAGES.header.changeOwnPassword}
        </Menu.Item>
        <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={() => logout.mutate()}>
          {UI_MESSAGES.header.logout}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
    </>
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
  const [replacing, { open, close }] = useDisclosure();

  // Grace-период истёк — это уже ограниченный режим (RestrictedBanner).
  if (!status.data?.degraded || status.data.restricted || status.data.graceDaysLeft === undefined) {
    return null;
  }

  const { graceDaysLeft } = status.data;

  return (
    <Alert color="orange" title={UI_MESSAGES.header.hardwareChanged} mb="lg">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{hardwareGraceMessage(graceDaysLeft)}</Text>
        <Button size="compact-sm" variant="default" onClick={open}>
          {UI_MESSAGES.license.enterKey}
        </Button>
      </Stack>
      <LicenseReplaceModal opened={replacing} onClose={close} />
    </Alert>
  );
}

/**
 * Ограниченный режим (ADR-0027): лицензия записана, но недействительна.
 * Вход, журнал, двери и отзыв доступа работают; остальное сервер
 * отклоняет `license.restricted` — баннер объясняет почему и даёт
 * ввести новый ключ, не уходя с текущего экрана.
 */
function RestrictedBanner() {
  const status = useActivationStatus();
  const [replacing, { open, close }] = useDisclosure();

  if (!status.data?.restricted) return null;

  return (
    <Alert color="red" title={UI_MESSAGES.license.restrictedTitle} mb="lg">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{UI_MESSAGES.license.restrictedMessage}</Text>
        <Button size="compact-sm" color="red" onClick={open}>
          {UI_MESSAGES.license.enterKey}
        </Button>
      </Stack>
      <LicenseReplaceModal opened={replacing} onClose={close} />
    </Alert>
  );
}

export const rootRoute = createRootRoute({
  component: RootLayout,
});
