import { Badge, Button, Group, Modal, Stack, Table, Text, Title } from '@mantine/core';
import { UI_MESSAGES, type UserListItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { USERS_KEY, usersApi } from '../api/users';
import { ChangePasswordModal } from '../components/users/ChangePasswordModal';
import { UserForm } from '../components/users/UserForm';
import { PermissionGate } from '../components/PermissionGate';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { notify } from '../lib/notify';
import { rootRoute } from './root';

export { USERS_KEY };

/**
 * Список пользователей и управление их правами (см. шаг 32).
 *
 * Вся страница — под users.view: оператор без этого права не должен
 * видеть даже пустую таблицу (см. PermissionGate на маршруте ниже).
 */
function UsersPage() {
  const queryClient = useQueryClient();
  const currentUser = useCurrentUser();

  const users = useQuery({
    queryKey: USERS_KEY,
    queryFn: () => usersApi.list(),
  });

  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [changingPasswordFor, setChangingPasswordFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<UserListItem | null>(null);

  const editingUser = useQuery({
    queryKey: [...USERS_KEY, editing],
    queryFn: () => usersApi.get(editing as string),
    enabled: typeof editing === 'string' && editing !== 'new',
  });

  const remove = useMutation({
    mutationFn: (id: string) => usersApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: USERS_KEY });
      notify.success(UI_MESSAGES.users.deleted);
      setDeleting(null);
    },
  });

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Title order={2}>{UI_MESSAGES.users.title}</Title>
        <PermissionGate permission="users.create">
          <Button onClick={() => setEditing('new')}>{UI_MESSAGES.users.create}</Button>
        </PermissionGate>
      </Group>

      <Table striped highlightOnHover verticalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{UI_MESSAGES.users.columnLogin}</Table.Th>
            <Table.Th>{UI_MESSAGES.users.columnDisplayName}</Table.Th>
            <Table.Th>{UI_MESSAGES.users.columnStatus}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {users.data?.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              isSelf={user.id === currentUser.data?.id}
              onEdit={() => setEditing(user.id)}
              onChangePassword={() => setChangingPasswordFor(user.id)}
              onDelete={() => setDeleting(user)}
            />
          ))}
        </Table.Tbody>
      </Table>

      {users.data?.length === 0 && (
        <Text c="dimmed" ta="center">
          {UI_MESSAGES.users.empty}
        </Text>
      )}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? UI_MESSAGES.users.createTitle : UI_MESSAGES.users.editTitle}
        size="lg"
      >
        {editing === 'new' && <UserForm onSuccess={() => setEditing(null)} />}
        {editing !== null && editing !== 'new' && editingUser.data && (
          <UserForm user={editingUser.data} onSuccess={() => setEditing(null)} />
        )}
      </Modal>

      {changingPasswordFor && (
        <ChangePasswordModal
          userId={changingPasswordFor}
          opened
          onClose={() => setChangingPasswordFor(null)}
        />
      )}

      <Modal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        title={UI_MESSAGES.users.confirmDeleteTitle}
      >
        <Stack gap="md">
          <Text>{deleting && UI_MESSAGES.users.confirmDeleteMessage(deleting.login)}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleting(null)}>
              {UI_MESSAGES.users.cancel}
            </Button>
            <Button
              color="red"
              loading={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {UI_MESSAGES.users.confirmDeleteConfirm}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function UserRow({
  user,
  isSelf,
  onEdit,
  onChangePassword,
  onDelete,
}: {
  user: UserListItem;
  isSelf: boolean;
  onEdit: () => void;
  onChangePassword: () => void;
  onDelete: () => void;
}) {
  // Изменить карточку суперадмина может только он сам (см.
  // UsersService.assertSuperadminNotTouched) — показывать заведомо
  // отказную кнопку другим операторам не нужно (задание шага 32).
  const canShowEdit = !user.isSuperadmin || isSelf;

  return (
    <Table.Tr>
      <Table.Td>
        <Group gap="xs">
          <Text size="sm">{user.login}</Text>
          {user.isSuperadmin && <Badge size="sm">{UI_MESSAGES.users.superadminBadge}</Badge>}
        </Group>
      </Table.Td>
      <Table.Td>{user.displayName}</Table.Td>
      <Table.Td>
        <Badge color={user.isActive ? 'green' : 'gray'} variant="light">
          {user.isActive ? UI_MESSAGES.users.statusActive : UI_MESSAGES.users.statusDisabled}
        </Badge>
      </Table.Td>
      <Table.Td>
        {/* w="100%" обязателен: без него Group сжимается по контенту, и
            у строки с меньшим числом кнопок (например, суперадмина без
            «Удалить») правый край не совпадает с соседними строками —
            justify="flex-end" выравнивает содержимое внутри Group, а не
            саму Group внутри ячейки. */}
        <Group gap="xs" justify="flex-end" wrap="nowrap" w="100%">
          {canShowEdit && (
            <PermissionGate permission="users.update">
              <Button size="xs" variant="light" onClick={onEdit}>
                {UI_MESSAGES.users.edit}
              </Button>
            </PermissionGate>
          )}
          <PermissionGate permission="users.update">
            <Button size="xs" variant="light" onClick={onChangePassword}>
              {UI_MESSAGES.users.changePassword}
            </Button>
          </PermissionGate>
          {!user.isSuperadmin && (
            <PermissionGate permission="users.delete">
              <Button size="xs" color="red" variant="light" onClick={onDelete}>
                {UI_MESSAGES.users.delete}
              </Button>
            </PermissionGate>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

export const usersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/users',
  component: () => (
    <PermissionGate permission="users.view">
      <UsersPage />
    </PermissionGate>
  ),
});
