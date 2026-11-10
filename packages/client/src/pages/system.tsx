import { Alert, Button, Center, Loader, SimpleGrid, Stack, Tabs } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { systemApi } from '../api/system';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { SystemStatusCard } from '../components/home/SystemStatusCard';
import { PermissionGate } from '../components/PermissionGate';
import { BackupCard } from '../components/system/BackupCard';
import { LicenseCard } from '../components/system/LicenseCard';
import { ReportSigningCard } from '../components/system/ReportSigningCard';
import { ServerTimeCard } from '../components/system/ServerTimeCard';
import { StorageTab } from '../components/system/storage/StorageTab';
import { SystemMonitoring } from '../components/system/SystemMonitoring';
import { queryKeys } from '../lib/query-keys';

const OVERVIEW = 'overview';
const MONITORING = 'monitoring';
const STORAGE = 'storage';

/**
 * Раздел «Система» (аудит 2026-10): состояние сервера (health), лицензия,
 * время и пояс; вкладка «Мониторинг» — показания сервера в реальном времени
 * (ADR-0028); вкладка «Хранение» — место на карте памяти, сроки и архив журнала
 * (шаг 238, ADR-0047). Настройки ОС (сеть, NTP, сертификат) — пока на устройстве,
 * через установщика (docs/production.md).
 */
function SystemPage() {
  const { tab } = useSearch({ from: '/system' });
  const navigate = useNavigate({ from: '/system' });

  return (
    <Stack gap="lg">
      <PageHeader title={UI_MESSAGES.system.title} description={UI_MESSAGES.system.subtitle} />

      {/* keepMounted={false}: поток мониторинга открыт, только пока его вкладка на экране. */}
      <Tabs
        value={tab ?? OVERVIEW}
        onChange={(value) =>
          void navigate({ search: value === MONITORING || value === STORAGE ? { tab: value } : {}, replace: true })
        }
        keepMounted={false}
      >
        <Tabs.List mb="lg">
          <Tabs.Tab value={OVERVIEW}>{UI_MESSAGES.system.tabOverview}</Tabs.Tab>
          <Tabs.Tab value={MONITORING}>{UI_MESSAGES.system.tabMonitoring}</Tabs.Tab>
          <Tabs.Tab value={STORAGE}>{UI_MESSAGES.system.tabStorage}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value={OVERVIEW}>
          <SystemOverview />
        </Tabs.Panel>
        <Tabs.Panel value={MONITORING}>
          <SystemMonitoring />
        </Tabs.Panel>
        <Tabs.Panel value={STORAGE}>
          <StorageTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function SystemOverview() {
  const info = useQuery({ queryKey: queryKeys.system, queryFn: systemApi.info });

  return (
    <Stack gap="lg">
      {info.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {info.isError && (
        <Alert color="red" title={UI_MESSAGES.common.noConnection}>
          <Button variant="default" size="xs" onClick={() => void info.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
        <SystemStatusCard />
        {info.data && <LicenseCard license={info.data.license} />}
        {info.data && <ServerTimeCard info={info.data} />}
        {info.data && <BackupCard backup={info.data.backup} now={info.dataUpdatedAt} />}
        {info.data && <ReportSigningCard publicKey={info.data.reportSigningKey} />}
      </SimpleGrid>
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function SystemRouteComponent() {
  return (
    <PermissionGate permission="system.view" fallback={<NoAccess />}>
      <SystemPage />
    </PermissionGate>
  );
}
