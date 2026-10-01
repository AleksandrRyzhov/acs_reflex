import { Alert, Anchor, Badge, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type PersonaDeviceSync, type PersonaDeviceSyncState } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { personasApi } from '../../../api/personas';
import { queryKeys } from '../../../lib/query-keys';
import { SectionCard } from '../../common/SectionCard';
import { IconFaceId } from '../../icons';

const T = UI_MESSAGES.personaDevices;

const STATE_COLORS: Record<PersonaDeviceSyncState, string> = {
  synced: 'teal',
  pending: 'blue',
  failed: 'red',
  inactive: 'gray',
};

/**
 * «На устройствах» в карточке сотрудника (шаг 118): записан ли он на каждом
 * устройстве своей группы, ждёт ли записи или удаления, отказал ли терминал.
 *
 * Монтируется под PermissionGate devices.view (routes/persona.tsx): сервер
 * требует и personas.view, и devices.view. Перечитывается по
 * device.syncProgress и по изменениям сотрудника — invalidation-map.ts.
 */
export function PersonaDevicesSection({ personaId }: { personaId: string }) {
  const devices = useQuery({
    queryKey: queryKeys.personas.devices(personaId),
    queryFn: () => personasApi.devices(personaId),
  });

  return (
    <SectionCard title={T.title} icon={<IconFaceId size={16} />}>
      {devices.isPending && <Loader size="sm" />}
      {devices.isError && <Alert color="red">{devices.error.message}</Alert>}
      {devices.isSuccess && devices.data.length === 0 && (
        <Text size="sm" c="dimmed">
          {T.empty}
        </Text>
      )}
      {devices.isSuccess && devices.data.length > 0 && (
        <div className="rx-id-list">
          {devices.data.map((item) => (
            <div
              key={item.deviceId}
              className="rx-id-row"
              // Со строкой хода или отказа под именем бейдж — вверху, иначе по центру.
              data-align={item.pending !== null || item.error ? 'start' : undefined}
            >
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Anchor
                  size="sm"
                  fw={500}
                  truncate
                  renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: item.deviceId }} />}
                >
                  {item.deviceName}
                </Anchor>
                {item.pending !== null && (
                  <Text size="xs" c="dimmed">
                    {T.pending[item.pending]}
                  </Text>
                )}
                {/* Причина отказа — готовым текстом с сервера. */}
                {item.error && (
                  <Text size="xs" c="red" style={{ overflowWrap: 'anywhere' }}>
                    {item.error.message}
                  </Text>
                )}
              </Stack>
              <Group gap={0} style={{ flex: 'none' }}>
                <DeviceState item={item} />
              </Group>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function DeviceState({ item }: { item: PersonaDeviceSync }) {
  const badge = (
    <Badge color={STATE_COLORS[item.state]} variant="light">
      {T.states[item.state]}
    </Badge>
  );
  return item.state === 'inactive' ? <Tooltip label={T.inactiveHint}>{badge}</Tooltip> : badge;
}
