import { Alert, Button, Center, Group, Loader, Modal, Stack, Table, Text, Tooltip } from '@mantine/core';
import { ACCESS_GROUPS_LIMIT, UI_MESSAGES, type AccessGroupListItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { accessGroupsApi } from '../api/access-groups';
import { AccessGroupForm } from '../components/access-groups/AccessGroupForm';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconShieldCheck } from '../components/icons';
import { rootRoute } from '../routes/root';

/** Справочник групп доступа (шаг 56, по образцу шага 45) — последний экран фазы F. */
function AccessGroupsPage() {
  const queryClient = useQueryClient();

  const accessGroups = useQuery({
    queryKey: queryKeys.accessGroups.all,
    queryFn: () => accessGroupsApi.list(),
  });

  // Справочник грузим сразу — нужен форме (зоны с дверями и расписания).
  const reference = useQuery({
    queryKey: queryKeys.accessGroups.reference,
    queryFn: () => accessGroupsApi.reference(),
  });

  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AccessGroupListItem | null>(null);

  // Изменение открывается по свежим данным GET /access-groups/:id, а не по строке
  // списка: в списке нет состава (задание шага 56, п. 2).
  const editingGroupId = editingId !== null && editingId !== 'new' ? editingId : null;
  const editingGroup = useQuery({
    queryKey: queryKeys.accessGroups.detail(editingGroupId ?? ''),
    queryFn: () => accessGroupsApi.get(editingGroupId as string),
    enabled: editingGroupId !== null,
  });

  const remove = useMutation({
    mutationFn: (id: string) => accessGroupsApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.accessGroups.all });
      notify.success(UI_MESSAGES.accessGroups.deleted);
      setDeleting(null);
    },
  });

  const count = accessGroups.data?.length ?? 0;
  const limitReached = count >= ACCESS_GROUPS_LIMIT;

  const addButton = (
    <Tooltip label={UI_MESSAGES.accessGroups.limitReachedHint} disabled={!limitReached}>
      <span>
        <GatedButton
          permission="accessGroups.manage"
          disabled={limitReached}
          onClick={() => setEditingId('new')}
        >
          {UI_MESSAGES.accessGroups.create}
        </GatedButton>
      </span>
    </Tooltip>
  );

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.accessGroups.title}
        actions={
          <Group gap="md">
            <Text size="sm" c="dimmed">
              {UI_MESSAGES.accessGroups.usage(count, ACCESS_GROUPS_LIMIT)}
            </Text>
            {addButton}
          </Group>
        }
      />

      {accessGroups.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {accessGroups.isError && (
        <Alert color="red" title={accessGroups.error.message}>
          <Button variant="light" onClick={() => accessGroups.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {accessGroups.isSuccess && accessGroups.data.length === 0 && (
        <EmptyBlock
          icon={<IconShieldCheck size={22} />}
          title={UI_MESSAGES.accessGroups.empty}
          action={addButton}
        />
      )}

      {accessGroups.isSuccess && accessGroups.data.length > 0 && (
        <Table.ScrollContainer minWidth={760} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{UI_MESSAGES.accessGroups.columnName}</Table.Th>
                <Table.Th>{UI_MESSAGES.accessGroups.columnDescription}</Table.Th>
                <Table.Th>{UI_MESSAGES.accessGroups.columnZoneCount}</Table.Th>
                <Table.Th>{UI_MESSAGES.accessGroups.columnDoorCount}</Table.Th>
                <Table.Th>{UI_MESSAGES.accessGroups.columnUpdatedAt}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {accessGroups.data.map((group) => (
                <Table.Tr key={group.id}>
                  <Table.Td>{group.name}</Table.Td>
                  <Table.Td>{group.description ?? UI_MESSAGES.accessGroups.emptyDescription}</Table.Td>
                  <Table.Td>{group.zoneCount}</Table.Td>
                  <Table.Td>{group.doorCount}</Table.Td>
                  <Table.Td>{formatDateTime(group.updatedAt)}</Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap" w="100%">
                      <GatedButton
                        permission="accessGroups.manage"
                        size="compact-sm"
                        variant="subtle"
                        onClick={() => setEditingId(group.id)}
                      >
                        {UI_MESSAGES.common.edit}
                      </GatedButton>
                      <GatedButton
                        permission="accessGroups.manage"
                        size="compact-sm"
                        color="red"
                        variant="subtle"
                        onClick={() => setDeleting(group)}
                      >
                        {UI_MESSAGES.common.delete}
                      </GatedButton>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <Modal
        opened={editingId !== null}
        onClose={() => setEditingId(null)}
        title={editingId === 'new' ? UI_MESSAGES.accessGroups.createTitle : UI_MESSAGES.accessGroups.editTitle}
        size="lg"
      >
        {editingId === 'new' && reference.isSuccess && (
          <AccessGroupForm reference={reference.data} onSuccess={() => setEditingId(null)} />
        )}
        {editingId !== null && editingId !== 'new' && reference.isSuccess && editingGroup.isSuccess && (
          <AccessGroupForm
            group={editingGroup.data}
            reference={reference.data}
            onSuccess={() => setEditingId(null)}
          />
        )}
        {editingId !== null && (reference.isPending || (editingId !== 'new' && editingGroup.isPending)) && (
          <Center py="xl">
            <Loader />
          </Center>
        )}
      </Modal>

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.accessGroups.confirmDeleteTitle}
        message={deleting ? UI_MESSAGES.accessGroups.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export const accessGroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/access-groups',
  component: () => (
    <PermissionGate permission="accessGroups.view" fallback={<NoAccess />}>
      <AccessGroupsPage />
    </PermissionGate>
  ),
});
