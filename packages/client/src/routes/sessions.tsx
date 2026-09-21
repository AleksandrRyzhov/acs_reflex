import { Badge, Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import type { SessionInfo } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { authApi } from '../api/auth';
import { rootRoute } from './root';

const SESSIONS_KEY = ['auth', 'sessions'] as const;

/**
 * Список сессий текущего пользователя.
 *
 * Парсинг User-Agent в устройство/браузер — отдельная задача не по
 * плану (см. шаг 26): строка показывается как есть.
 */
function SessionsPage() {
  const queryClient = useQueryClient();

  const sessions = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: () => authApi.sessions(),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => authApi.revokeSession(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
  });

  return (
    <Stack gap="md">
      <Title order={2}>Мои сессии</Title>

      <Table striped highlightOnHover verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Устройство / браузер</Table.Th>
            <Table.Th>IP-адрес</Table.Th>
            <Table.Th>Вход</Table.Th>
            <Table.Th>Последняя активность</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {sessions.data?.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              onRevoke={() => revoke.mutate(session.id)}
              revoking={revoke.isPending && revoke.variables === session.id}
            />
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

function SessionRow({
  session,
  onRevoke,
  revoking,
}: {
  session: SessionInfo;
  onRevoke: () => void;
  revoking: boolean;
}) {
  return (
    <Table.Tr>
      <Table.Td>
        <Group gap="xs">
          <Text size="sm">{session.userAgent ?? '—'}</Text>
          {session.current && <Badge size="sm">Эта сессия</Badge>}
        </Group>
      </Table.Td>
      <Table.Td>{session.ipAddress ?? '—'}</Table.Td>
      <Table.Td>{formatDateTime(session.createdAt)}</Table.Td>
      <Table.Td>{formatDateTime(session.lastSeenAt)}</Table.Td>
      <Table.Td>
        {!session.current && (
          <Button size="xs" color="red" variant="light" loading={revoking} onClick={onRevoke}>
            Завершить
          </Button>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU');
}

export const sessionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sessions',
  component: SessionsPage,
});
