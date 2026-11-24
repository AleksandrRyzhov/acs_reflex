import { AppShell, Alert, Burger, Button, Center, Group, Loader, Stack, Text } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { DOOR_ALARM_SECTIONS, PHOTO_REJECTION_SECTIONS, UI_MESSAGES, hardwareGraceMessage } from '@reflex/shared';
import { Outlet, createRootRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { IncomingCallDock } from '../components/intercom/IncomingCallDock';
import { DoorAlarmNotifier } from '../components/journal/DoorAlarmNotifier';
import { PhotoRejectionNotifier } from '../components/personas/PhotoRejectionNotifier';
import { ServerClockBanner } from '../components/devices/ServerClockBanner';
import { FeatureGate } from '../components/FeatureGate';
import { PermissionGate } from '../components/PermissionGate';
import { LicenseReplaceModal } from '../components/license/LicenseReplaceModal';
import { AppNavbar, BrandLink } from '../components/layout/AppNavbar';
import { LiveNotices } from '../components/layout/LiveNotices';
import { ClockSkewBanner } from '../components/layout/ClockSkewBanner';
import { ColorSchemeMenu } from '../components/layout/ColorSchemeMenu';
import { ShellControls } from '../components/layout/ShellControls';
import { useLiveSection } from '../lib/live/current-section';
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
  // Шапка — только на телефоне (меню там за бургером). Читается сразу, а не в эффекте:
  // иначе на компьютере шапка мелькала бы при каждой загрузке. 48em — брейкпоинт sm, как у navbar.
  const isDesktop = useMediaQuery('(min-width: 48em)', true, { getInitialValueInEffect: false });

  // currentUser.isError означает «сессии нет» (401) — это обычное
  // состояние для незалогиненного посетителя, не сбой (см. useCurrentUser).
  const isAuthenticated = currentUser.isSuccess;
  // Раздел открытой вкладки (ADR-0036): тревоги, отказы фото и выключатель
  // звука — только на своих вкладках, а не на любом экране.
  const section = useLiveSection();
  const alarmsHere = section !== null && DOOR_ALARM_SECTIONS.includes(section);
  const alarmPermission = alarmsHere ? (section === 'photoControl' ? 'photoControl.view' : 'journal.view') : null;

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

  const user = isAuthenticated ? { displayName: currentUser.data.displayName, login: currentUser.data.login } : null;

  return (
    <AppShell
      layout="alt"
      header={{ height: 60, collapsed: isDesktop }}
      navbar={{ width: 260, breakpoint: 'sm', collapsed: { mobile: !navbarOpened } }}
      padding={{ base: 'md', md: 'xl' }}
    >
      <AppShell.Header className="rx-header">
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            {isAuthenticated && (
              <Burger
                opened={navbarOpened}
                onClick={toggleNavbar}
                size="sm"
                aria-label={UI_MESSAGES.header.toggleNavigation}
              />
            )}
            <BrandLink onNavigate={closeNavbar} compact />
          </Group>
          {user ? (
            <ShellControls placement="header" user={user} alarmPermission={alarmPermission} />
          ) : (
            <ColorSchemeMenu />
          )}
        </Group>
      </AppShell.Header>

      {user && (
        <AppNavbar
          onNavigate={closeNavbar}
          footer={<ShellControls placement="navbar" user={user} alarmPermission={alarmPermission} />}
        />
      )}

      <AppShell.Main>
        <div className="rx-page">
          <DegradedBanner />
          {isAuthenticated && <RestrictedBanner />}
          {isAuthenticated && <ServerClockBanner />}
          {isAuthenticated && <ClockSkewBanner />}
          {isAuthenticated && <LiveNotices meId={currentUser.data.id} />}
          {/* Звонок домофона адресату (шаг 179) — на любом экране, право не нужно; домофония выключена — не монтируется (ADR-0052). */}
          {isAuthenticated && (
            <FeatureGate feature="intercom">
              <IncomingCallDock meId={currentUser.data.id} />
            </FeatureGate>
          )}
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
