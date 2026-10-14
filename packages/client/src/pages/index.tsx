import { SimpleGrid, Stack } from '@mantine/core';
import { UI_MESSAGES, welcomeMessage } from '@reflex/shared';
import { PageHeader } from '../components/common/PageHeader';
import { DevicesOverviewCard } from '../components/home/DevicesOverviewCard';
import { LatestPassagesCard } from '../components/home/LatestPassagesCard';
import { PresenceCard } from '../components/home/PresenceCard';
import { QuickActions } from '../components/home/QuickActions';
import { SystemStatusCard } from '../components/home/SystemStatusCard';
import { PermissionGate } from '../components/PermissionGate';
import { useCurrentUser } from '../hooks/useCurrentUser';

/**
 * Главная (аудит 2026-10): вместо плиток, повторявших меню, — что происходит
 * на объекте: состояние системы, устройства не на связи, последние проходы и
 * частые действия. Каждый блок — под своим правом.
 */
function IndexPage() {
  const currentUser = useCurrentUser();

  return (
    <Stack gap="lg">
      <PageHeader
        title={currentUser.data ? welcomeMessage(currentUser.data.displayName) : UI_MESSAGES.home.title}
        description={UI_MESSAGES.home.subtitle}
      />

      <QuickActions />

      {/* Карточки одной высоты — ячейки сетки тянутся по самой высокой (шаг 146). */}
      <SimpleGrid cols={{ base: 1, md: 2, xl: 3 }} spacing="lg">
        <SystemStatusCard />
        <PermissionGate permission="devices.view">
          <DevicesOverviewCard />
        </PermissionGate>
        <PermissionGate permission="reports.view">
          <PresenceCard />
        </PermissionGate>
      </SimpleGrid>

      <PermissionGate permission="journal.view">
        <LatestPassagesCard />
      </PermissionGate>
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function IndexRouteComponent() {
  return <IndexPage />;
}
