import { Alert, Button, Center, Loader, SimpleGrid, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { devicesApi } from '../api/devices';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { AllDoorsPanel } from '../components/devices/AllDoorsPanel';
import { DeviceControlPanel } from '../components/devices/DeviceControlPanel';
import { IconRemote } from '../components/icons';
import { PermissionGate } from '../components/PermissionGate';
import { queryKeys } from '../lib/query-keys';

/**
 * Виртуальный пульт: двери и перезагрузка всех терминалов на одном экране —
 * рабочее место поста, а не настройка устройства (раньше — блок «Управление»
 * на странице устройства, шаг 120).
 *
 * Два запроса на весь экран — список и состояния связи (одним ответом на все
 * устройства), а не по запросу на карточку. Выключенные устройства не
 * показываются: связь с ними не держится, пульт им бесполезен.
 */
function RemotePage() {
  const devices = useQuery({
    queryKey: queryKeys.devices.all,
    queryFn: () => devicesApi.list(),
    select: (items) => items.filter((device) => device.enabled),
  });
  const statuses = useQuery({
    queryKey: queryKeys.devices.statuses,
    queryFn: () => devicesApi.statuses(),
    select: (items) => new Map(items.map((status) => [status.deviceId, status])),
  });

  return (
    <Stack gap="md">
      <PageHeader title={UI_MESSAGES.nav.remote} description={UI_MESSAGES.devices.remoteDescription} />

      {devices.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {devices.isError && (
        <Alert color="red" title={devices.error.message}>
          <Button variant="light" onClick={() => devices.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {devices.isSuccess && devices.data.length === 0 && (
        <EmptyBlock icon={<IconRemote size={22} />} title={UI_MESSAGES.devices.remoteEmpty} />
      )}

      {devices.isSuccess && devices.data.length > 1 && <AllDoorsPanel />}

      {devices.isSuccess && devices.data.length > 0 && (
        <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
          {devices.data.map((device) => (
            <DeviceControlPanel key={device.id} device={device} status={statuses.data?.get(device.id) ?? null} />
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function RemoteRouteComponent() {
  return (
    <PermissionGate permission="devices.control" fallback={<NoAccess />}>
      <RemotePage />
    </PermissionGate>
  );
}
