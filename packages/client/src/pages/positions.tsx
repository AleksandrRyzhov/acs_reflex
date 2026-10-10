import { Alert, Button, Center, Group, Loader, Modal, Stack, Table } from '@mantine/core';
import { UI_MESSAGES, type PositionItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { positionsApi } from '../api/positions';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PositionForm } from '../components/positions/PositionForm';
import { PermissionGate } from '../components/PermissionGate';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconBriefcase } from '../components/icons';
import { rootRoute } from '../routes/root';

/** Справочник должностей (шаг 46) — копия структуры экрана устройств (шаг 45). */
function PositionsPage() {
  const queryClient = useQueryClient();

  const positions = useQuery({
    queryKey: queryKeys.positions.all,
    queryFn: () => positionsApi.list(),
  });

  const [editing, setEditing] = useState<PositionItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<PositionItem | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => positionsApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      notify.success(UI_MESSAGES.positions.deleted);
      setDeleting(null);
    },
  });

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.positions.title}
        actions={
          <GatedButton permission="positions.manage" onClick={() => setEditing('new')}>
            {UI_MESSAGES.positions.create}
          </GatedButton>
        }
      />

      {positions.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {positions.isError && (
        <Alert color="red" title={positions.error.message}>
          <Button variant="light" onClick={() => positions.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {positions.isSuccess && positions.data.length === 0 && (
        <EmptyBlock
          icon={<IconBriefcase size={22} />}
          title={UI_MESSAGES.positions.empty}
          action={
            <GatedButton permission="positions.manage" onClick={() => setEditing('new')}>
              {UI_MESSAGES.positions.create}
            </GatedButton>
          }
        />
      )}

      {positions.isSuccess && positions.data.length > 0 && (
        <Table striped highlightOnHover verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{UI_MESSAGES.positions.columnName}</Table.Th>
              <Table.Th>{UI_MESSAGES.positions.columnUpdatedAt}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {positions.data.map((position) => (
              <Table.Tr key={position.id}>
                <Table.Td>{position.name}</Table.Td>
                <Table.Td>{formatDateTime(position.updatedAt)}</Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap" w="100%">
                    <GatedButton
                      permission="positions.manage"
                      size="compact-sm"
                      variant="subtle"
                      onClick={() => setEditing(position)}
                    >
                      {UI_MESSAGES.common.edit}
                    </GatedButton>
                    <GatedButton
                      permission="positions.manage"
                      size="compact-sm"
                      color="red"
                      variant="subtle"
                      onClick={() => setDeleting(position)}
                    >
                      {UI_MESSAGES.common.delete}
                    </GatedButton>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? UI_MESSAGES.positions.createTitle : UI_MESSAGES.positions.editTitle}
      >
        {editing === 'new' && <PositionForm onSuccess={() => setEditing(null)} />}
        {editing !== null && editing !== 'new' && (
          <PositionForm position={editing} onSuccess={() => setEditing(null)} />
        )}
      </Modal>

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.positions.confirmDeleteTitle}
        message={deleting ? UI_MESSAGES.positions.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export const positionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/positions',
  component: () => (
    <PermissionGate permission="positions.view" fallback={<NoAccess />}>
      <PositionsPage />
    </PermissionGate>
  ),
});
