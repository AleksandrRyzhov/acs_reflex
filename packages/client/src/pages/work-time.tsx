import { Stack, Tabs } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { HolidayCalendarTab } from '../components/work-time/HolidayCalendarTab';
import { WorkSchedulesTab } from '../components/work-time/WorkSchedulesTab';

const T = UI_MESSAGES.workTime;
const SCHEDULES = 'schedules';
const CALENDAR = 'calendar';

/**
 * Раздел «Рабочее время» (шаг 151): графики работы и производственный
 * календарь — вкладками, открытая вкладка в URL.
 */
function WorkTimePage() {
  const { tab = SCHEDULES } = useSearch({ from: '/work-time' });
  const navigate = useNavigate({ from: '/work-time' });

  return (
    <Stack gap="md">
      <PageHeader
        title={T.title}
        actions={
          tab === SCHEDULES && (
            <GatedButton permission="workTime.manage" onClick={() => void navigate({ to: '/work-time/schedules/new' })}>
              {T.createSchedule}
            </GatedButton>
          )
        }
      />

      <Tabs
        value={tab}
        onChange={(value) => void navigate({ search: { tab: value === CALENDAR ? CALENDAR : SCHEDULES }, replace: true })}
        keepMounted={false}
      >
        <Tabs.List mb="lg">
          <Tabs.Tab value={SCHEDULES}>{T.tabSchedules}</Tabs.Tab>
          <Tabs.Tab value={CALENDAR}>{T.tabCalendar}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value={SCHEDULES}>
          <WorkSchedulesTab />
        </Tabs.Panel>
        <Tabs.Panel value={CALENDAR}>
          <HolidayCalendarTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

/** Компонент маршрута — грузится лениво (разбиение бандла, аудит 2026-10). */
export function WorkTimeRouteComponent() {
  return (
    <PermissionGate permission="workTime.view" fallback={<NoAccess />}>
      <WorkTimePage />
    </PermissionGate>
  );
}
