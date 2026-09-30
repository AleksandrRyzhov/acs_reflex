import { Alert, Anchor, Badge, Loader, Paper, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import { UI_MESSAGES, type PersonaDeviceSync, type PersonaDeviceSyncState } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { personasApi } from '../../../api/personas';
import { queryKeys } from '../../../lib/query-keys';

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
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={3}>{T.title}</Title>
        {devices.isPending && <Loader size="sm" />}
        {devices.isError && <Alert color="red">{devices.error.message}</Alert>}
        {devices.isSuccess && devices.data.length === 0 && (
          <Text size="sm" c="dimmed">
            {T.empty}
          </Text>
        )}
        {devices.isSuccess && devices.data.length > 0 && (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.device}</Table.Th>
                <Table.Th>{T.state}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {devices.data.map((item) => (
                <Table.Tr key={item.deviceId}>
                  <Table.Td>
                    <Anchor renderRoot={(props) => <Link {...props} to="/devices/$deviceId" params={{ deviceId: item.deviceId }} />}>
                      {item.deviceName}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    <DeviceState item={item} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Paper>
  );
}

function DeviceState({ item }: { item: PersonaDeviceSync }) {
  const badge = (
    <Badge color={STATE_COLORS[item.state]} variant="light">
      {T.states[item.state]}
    </Badge>
  );
  return (
    <Stack gap={4}>
      {item.state === 'inactive' ? <Tooltip label={T.inactiveHint}>{badge}</Tooltip> : badge}
      {item.pending !== null && (
        <Text size="xs" c="dimmed">
          {T.pending[item.pending]}
        </Text>
      )}
      {/* Причина отказа — готовым текстом с сервера. */}
      {item.error && (
        <Text size="sm" c="red" style={{ overflowWrap: 'anywhere' }}>
          {item.error.message}
        </Text>
      )}
    </Stack>
  );
}
