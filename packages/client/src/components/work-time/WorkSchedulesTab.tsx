import { Alert, Badge, Button, Center, Group, Loader, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type WorkScheduleListItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { workSchedulesApi } from '../../api/work-time';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconClock } from '../icons';

const T = UI_MESSAGES.workTime;

/** Вкладка «Графики» (шаг 151): справочник графиков работы со счётчиками назначений. */
export function WorkSchedulesTab() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<WorkScheduleListItem | null>(null);

  const schedules = useQuery({ queryKey: queryKeys.workSchedules.list, queryFn: workSchedulesApi.list });

  // Используемый график сервер не удалит (workSchedule.inUse) — ошибку покажет общая нотификация.
  const remove = useMutation({
    mutationFn: (id: string) => workSchedulesApi.remove(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.workSchedules.all });
      notify.success(T.deleted);
    },
    onSettled: () => setDeleting(null),
  });

  const openEditor = (id: string) => void navigate({ to: '/work-time/schedules/$scheduleId', params: { scheduleId: id } });
  const create = () => void navigate({ to: '/work-time/schedules/new' });

  return (
    <Stack gap="md">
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
          icon={<IconClock size={22} />}
          title={T.emptySchedules}
          description={T.emptySchedulesHint}
          action={
            <GatedButton permission="workTime.manage" onClick={create}>
              {T.createFirstSchedule}
            </GatedButton>
          }
        />
      )}

      {schedules.isSuccess && schedules.data.length > 0 && (
        <Table.ScrollContainer minWidth={820} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{T.columnName}</Table.Th>
                <Table.Th w={130}>{T.columnKind}</Table.Th>
                <Table.Th>{T.columnSummary}</Table.Th>
                <Table.Th>{T.columnUsage}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {schedules.data.map((schedule) => (
                <Table.Tr key={schedule.id}>
                  <Table.Td>
                    <Text size="sm" fw={500}>
                      {schedule.name}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge color="gray">
                      {T.kindBadges[schedule.kind]}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{T.scheduleSummary(schedule)}</Table.Td>
                  <Table.Td>
                    <Text size="sm" c={schedule.usage.departments + schedule.usage.personas === 0 ? 'dimmed' : undefined}>
                      {T.usageLine(schedule.usage.departments, schedule.usage.personas)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <Button size="compact-sm" variant="subtle" onClick={() => openEditor(schedule.id)}>
                        {UI_MESSAGES.common.edit}
                      </Button>
                      <GatedButton
                        permission="workTime.manage"
                        size="compact-sm"
                        variant="subtle"
                        color="red"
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
        </Table.ScrollContainer>
      )}

      <ConfirmModal
        opened={deleting !== null}
        title={T.confirmDeleteTitle}
        message={deleting ? deleteMessage(deleting) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

function deleteMessage(schedule: WorkScheduleListItem): string {
  const { departments, personas } = schedule.usage;
  return departments + personas > 0
    ? T.confirmDeleteInUseMessage(schedule.name, T.usageLine(departments, personas))
    : T.confirmDeleteMessage(schedule.name);
}
