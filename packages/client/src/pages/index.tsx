import { Button, SimpleGrid, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { PageHeader } from '../components/common/PageHeader';
import { DevicesOverviewCard } from '../components/home/DevicesOverviewCard';
import { LatestPassagesCard } from '../components/home/LatestPassagesCard';
import { MissedCallsCard } from '../components/home/MissedCallsCard';
import { PresenceCard } from '../components/home/PresenceCard';
import { SystemStatusCard } from '../components/home/SystemStatusCard';
import { FeatureGate } from '../components/FeatureGate';
import { PermissionGate } from '../components/PermissionGate';
import { IconPlus } from '../components/icons';

/**
 * Главная (аудит 2026-10): вместо плиток, повторявших меню, — что происходит
 * на объекте: состояние системы, устройства не на связи, последние проходы.
 * Каждый блок — под своим правом.
 *
 * Ряда кнопок «Журнал / Фотоконтроль / Пульт» больше нет (ревизия 2026-10): он
 * повторял меню слева. Осталось одно частое действие бюро пропусков — добавить сотрудника.
 */
function IndexPage() {
  return (
    <Stack gap="lg">
      <PageHeader
        title={UI_MESSAGES.home.title}
        description={UI_MESSAGES.home.subtitle}
        actions={
          <PermissionGate permission="personas.create">
            <Button component={Link} to="/personas/new" leftSection={<IconPlus size={16} />}>
              {UI_MESSAGES.personas.addItem}
            </Button>
          </PermissionGate>
        }
      />

      {/* Мои пропущенные вызовы домофона за сутки (шаг 217): без права — адресат видит свои; пусто — блока нет.
          Домофония выключена (ADR-0052) — карточка не монтируется и не спрашивает сервер. */}
      <FeatureGate feature="intercom">
        <MissedCallsCard />
      </FeatureGate>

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
