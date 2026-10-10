import { Anchor, Center, Group, Loader, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { devicesApi } from '../../api/devices';
import { queryKeys } from '../../lib/query-keys';
import { SectionCard } from '../common/SectionCard';
import { DeviceStatusBadge } from '../devices/DeviceStatusBadge';
import { IconDeviceTablet } from '../icons';

const T = UI_MESSAGES.home;

/** Сколько проблемных устройств показывать поимённо; остальные — в разделе «Устройства». */
const PROBLEM_LIMIT = 8;

/**
 * Устройства на главной (под `devices.view`): сколько на связи и поимённо —
 * те, что нет. Отключённые намеренно и ещё не настроенные — не проблема.
 * Живое: статусы под ключом ['devices', …] будит device.statusChanged.
 */
export function DevicesOverviewCard() {
  const devices = useQuery({ queryKey: queryKeys.devices.all, queryFn: devicesApi.list });
  const statuses = useQuery({ queryKey: queryKeys.devices.statuses, queryFn: devicesApi.statuses });

  const allLink = (
    <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/devices" />}>
      {T.devicesAll}
    </Anchor>
  );

  if (devices.isPending || statuses.isPending) {
    return (
      <SectionCard title={T.devicesTitle} icon={<IconDeviceTablet size={16} />} aside={allLink}>
        <Center py="md">
          <Loader size="sm" />
        </Center>
      </SectionCard>
    );
  }

  const names = new Map((devices.data ?? []).map((device) => [device.id, device.name]));
  const watched = (statuses.data ?? []).filter((status) => status.state !== 'disabled' && status.state !== 'unconfigured');
  const online = watched.filter((status) => status.state === 'online').length;
  const problems = watched.filter((status) => status.state !== 'online');

  return (
    <SectionCard title={T.devicesTitle} icon={<IconDeviceTablet size={16} />} aside={allLink}>
      {watched.length === 0 ? (
        <Text size="sm" c="dimmed">
          {(devices.data ?? []).length === 0 ? T.devicesNone : T.devicesNoneConnected}
        </Text>
      ) : (
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {problems.length === 0 ? T.devicesAllOnline : T.devicesOnline(online, watched.length)}
          </Text>
          {problems.slice(0, PROBLEM_LIMIT).map((status) => (
            <Group key={status.deviceId} justify="space-between" gap="xs" wrap="nowrap">
              <Anchor
                size="sm"
                truncate
                renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: status.deviceId }} />}
              >
                {names.get(status.deviceId) ?? UI_MESSAGES.common.emptyValue}
              </Anchor>
              <DeviceStatusBadge status={status} />
            </Group>
          ))}
        </Stack>
      )}
    </SectionCard>
  );
}
