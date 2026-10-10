import { Alert, Center, Loader, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { createRoute, useParams } from '@tanstack/react-router';
import { schedulesApi } from '../api/schedules';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { ScheduleEditor } from '../components/schedules/ScheduleEditor';
import { usePermission } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';
import { rootRoute } from '../routes/root';

/**
 * Редактор расписания — отдельная страница (шаг 53), а не модалка:
 * неделя с интервалами в модалку не помещается.
 *
 * Без `schedules.manage` открывается только для чтения (поля `disabled`,
 * кнопки сохранения нет) — гейт `schedules.view` пускает на саму страницу.
 */
function NewSchedulePage() {
  const canManage = usePermission('schedules.manage');

  return (
    <Stack gap="md">
      <PageHeader title={UI_MESSAGES.schedules.createTitle} />
      <ScheduleEditor readOnly={!canManage} />
    </Stack>
  );
}

function EditSchedulePage() {
  const { scheduleId } = useParams({ from: '/schedules/$scheduleId' });
  const canManage = usePermission('schedules.manage');

  const schedule = useQuery({
    queryKey: queryKeys.schedules.detail(scheduleId),
    queryFn: () => schedulesApi.get(scheduleId),
  });

  return (
    <Stack gap="md">
      <PageHeader title={UI_MESSAGES.schedules.editTitle} />

      {schedule.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {schedule.isError && <Alert color="red" title={schedule.error.message} />}

      {schedule.isSuccess && <ScheduleEditor schedule={schedule.data} readOnly={!canManage} />}
    </Stack>
  );
}

export const scheduleNewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schedules/new',
  component: () => (
    <PermissionGate permission="schedules.view" fallback={<NoAccess />}>
      <NewSchedulePage />
    </PermissionGate>
  ),
});

export const scheduleEditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/schedules/$scheduleId',
  component: () => (
    <PermissionGate permission="schedules.view" fallback={<NoAccess />}>
      <EditSchedulePage />
    </PermissionGate>
  ),
});
