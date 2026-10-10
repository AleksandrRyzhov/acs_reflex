import { Badge, Button, Group, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type SessionInfo } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { authApi } from '../api/auth';
import { queryKeys } from '../lib/query-keys';
import { PageHeader } from '../components/common/PageHeader';
import { rootRoute } from '../routes/root';

const SESSIONS_KEY = queryKeys.sessions.all;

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
      <PageHeader title={UI_MESSAGES.sessions.title} />

      <Table striped highlightOnHover verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{UI_MESSAGES.sessions.device}</Table.Th>
            <Table.Th>{UI_MESSAGES.sessions.ipAddress}</Table.Th>
            <Table.Th>{UI_MESSAGES.sessions.loggedInAt}</Table.Th>
            <Table.Th>{UI_MESSAGES.sessions.lastSeenAt}</Table.Th>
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
          <Text size="sm">{session.userAgent ?? UI_MESSAGES.sessions.empty}</Text>
          {session.current && <Badge size="sm">{UI_MESSAGES.sessions.current}</Badge>}
        </Group>
      </Table.Td>
      <Table.Td>{session.ipAddress ?? UI_MESSAGES.sessions.empty}</Table.Td>
      <Table.Td>{formatDateTime(session.createdAt)}</Table.Td>
      <Table.Td>{formatDateTime(session.lastSeenAt)}</Table.Td>
      <Table.Td>
        {!session.current && (
          <Button size="compact-sm" color="red" variant="subtle" loading={revoking} onClick={onRevoke}>
            {UI_MESSAGES.sessions.revoke}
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
