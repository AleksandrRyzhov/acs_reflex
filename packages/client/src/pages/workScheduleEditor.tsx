import { Alert, Center, Loader, Stack } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { workSchedulesApi } from '../api/work-time';
import { BackButton } from '../components/common/BackButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { WorkScheduleEditor } from '../components/work-time/WorkScheduleEditor';
import { usePermission } from '../hooks/usePermission';
import { queryKeys } from '../lib/query-keys';

const T = UI_MESSAGES.workTime;

/** «← К графикам» — на вкладку графиков раздела. */
function BackToList() {
  const navigate = useNavigate();
  return <BackButton onClick={() => void navigate({ to: '/work-time', search: { tab: 'schedules' } })}>{T.backToList}</BackButton>;
}

/**
 * Редактор графика работы (шаг 151) — страница, а не шторка: рядом с формой
 * нужен календарь на два месяца. Без `workTime.manage` — только для чтения.
 */
function NewWorkSchedulePage() {
  const canManage = usePermission('workTime.manage');
  return (
    <Stack gap="md">
      <PageHeader title={T.newSchedule} above={<BackToList />} />
      <WorkScheduleEditor readOnly={!canManage} />
    </Stack>
  );
}

function EditWorkSchedulePage() {
  const { scheduleId } = useParams({ from: '/work-time/schedules/$scheduleId' });
  const canManage = usePermission('workTime.manage');
  const schedule = useQuery({
    queryKey: queryKeys.workSchedules.detail(scheduleId),
    queryFn: () => workSchedulesApi.get(scheduleId),
  });

  return (
    <Stack gap="md">
      <PageHeader title={schedule.data?.name ?? T.title} above={<BackToList />} />

      {schedule.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {schedule.isError && <Alert color="red" title={schedule.error.message} />}

      {/* key: другой график (или перечитанный после сохранения) — форма с его значениями. */}
      {schedule.isSuccess && <WorkScheduleEditor key={schedule.data.id} schedule={schedule.data} readOnly={!canManage} />}
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function WorkScheduleNewRouteComponent() {
  return (
    <PermissionGate permission="workTime.view" fallback={<NoAccess />}>
      <NewWorkSchedulePage />
    </PermissionGate>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function WorkScheduleEditRouteComponent() {
  return (
    <PermissionGate permission="workTime.view" fallback={<NoAccess />}>
      <EditWorkSchedulePage />
    </PermissionGate>
  );
}
