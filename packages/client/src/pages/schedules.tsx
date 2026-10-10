import { Alert, Button, Center, Group, Loader, Stack, Table } from '@mantine/core';
import { UI_MESSAGES, type ScheduleListItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { schedulesApi } from '../api/schedules';
import { ConfirmModal } from '../components/common/ConfirmModal';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { formatDateTime } from '../lib/format';
import { notify } from '../lib/notify';
import { queryKeys } from '../lib/query-keys';
import { EmptyBlock } from '../components/common/EmptyBlock';
import { IconCalendar } from '../components/icons';
import { rootRoute } from '../routes/root';

/** Список расписаний (шаг 53, по образцу шага 45). Редактор — на отдельной странице. */
function SchedulesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const schedules = useQuery({
    queryKey: queryKeys.schedules.all,
    queryFn: () => schedulesApi.list(),
  });

  const [deleting, setDeleting] = useState<ScheduleListItem | null>(null);

  const remove = useMutation({
    mutationFn: (id: string) => schedulesApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.schedules.all });
      notify.success(UI_MESSAGES.schedules.deleted);
      setDeleting(null);
    },
  });

  return (
    <Stack gap="md">
      <PageHeader
        title={UI_MESSAGES.schedules.title}
        actions={
          <GatedButton permission="schedules.manage" onClick={() => void navigate({ to: '/schedules/new' })}>
            {UI_MESSAGES.schedules.create}
          </GatedButton>
        }
      />

      {schedules.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {schedules.isError && (
        <Alert color="red" title={schedules.error.message}>
          <Button variant="light" onClick={() => schedules.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {schedules.isSuccess && schedules.data.length === 0 && (
        <EmptyBlock
          icon={<IconCalendar size={22} />}
          title={UI_MESSAGES.schedules.empty}
          action={
            <GatedButton permission="schedules.manage" onClick={() => void navigate({ to: '/schedules/new' })}>
              {UI_MESSAGES.schedules.create}
            </GatedButton>
          }
        />
      )}

      {schedules.isSuccess && schedules.data.length > 0 && (
        <Table striped highlightOnHover verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{UI_MESSAGES.schedules.columnName}</Table.Th>
              <Table.Th>{UI_MESSAGES.schedules.columnDescription}</Table.Th>
              <Table.Th>{UI_MESSAGES.schedules.columnIntervalCount}</Table.Th>
              <Table.Th>{UI_MESSAGES.schedules.columnAccessGroupCount}</Table.Th>
              <Table.Th>{UI_MESSAGES.schedules.columnUpdatedAt}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {schedules.data.map((schedule) => (
              <Table.Tr key={schedule.id}>
                <Table.Td>{schedule.name}</Table.Td>
                <Table.Td>{schedule.description ?? UI_MESSAGES.schedules.emptyDescription}</Table.Td>
                <Table.Td>{schedule.intervalCount}</Table.Td>
                <Table.Td>{schedule.accessGroupCount}</Table.Td>
                <Table.Td>{formatDateTime(schedule.updatedAt)}</Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap" w="100%">
                    <GatedButton
                      permission="schedules.manage"
                      size="compact-sm"
                      variant="subtle"
                      onClick={() => void navigate({ to: '/schedules/$scheduleId', params: { scheduleId: schedule.id } })}
                    >
                      {UI_MESSAGES.common.edit}
                    </GatedButton>
                    <GatedButton
                      permission="schedules.manage"
                      size="compact-sm"
                      color="red"
                      variant="subtle"
                      onClick={() => setDeleting(schedule)}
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

      <ConfirmModal
        opened={deleting !== null}
        title={UI_MESSAGES.schedules.confirmDeleteTitle}
        message={deleting ? UI_MESSAGES.schedules.confirmDeleteMessage(deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schedules',
  component: () => (
    <PermissionGate permission="schedules.view" fallback={<NoAccess />}>
      <SchedulesPage />
    </PermissionGate>
  ),
});
