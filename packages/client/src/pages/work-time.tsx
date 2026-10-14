import { Stack, Tabs } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { GatedButton } from '../components/common/GatedButton';
import { NoAccess } from '../components/common/NoAccess';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGate } from '../components/PermissionGate';
import { AbsenceModal, type AbsenceModalTarget } from '../components/work-time/AbsenceModal';
import { AbsencesTab } from '../components/work-time/AbsencesTab';
import { HolidayCalendarTab } from '../components/work-time/HolidayCalendarTab';
import { WorkSchedulesTab } from '../components/work-time/WorkSchedulesTab';

const T = UI_MESSAGES.workTime;
const SCHEDULES = 'schedules';
const CALENDAR = 'calendar';
const ABSENCES = 'absences';
const TABS = [SCHEDULES, CALENDAR, ABSENCES] as const;

/**
 * Раздел «Рабочее время»: графики работы и производственный календарь
 * (шаг 151), отсутствия (шаг 152) — вкладками, открытая вкладка в URL.
 */
function WorkTimePage() {
  const { tab = SCHEDULES } = useSearch({ from: '/work-time' });
  const navigate = useNavigate({ from: '/work-time' });
  const [absence, setAbsence] = useState<AbsenceModalTarget | null>(null);

  return (
    <Stack gap="md">
      <PageHeader
        title={T.title}
        actions={
          <>
            {tab === SCHEDULES && (
              <GatedButton permission="workTime.manage" onClick={() => void navigate({ to: '/work-time/schedules/new' })}>
                {T.createSchedule}
              </GatedButton>
            )}
            {tab === ABSENCES && (
              <GatedButton permission="workTime.manage" onClick={() => setAbsence({ persona: null })}>
                {T.absences.create}
              </GatedButton>
            )}
          </>
        }
      />

      <Tabs
        value={tab}
        // Фильтры отсутствий не теряются при переходе на другую вкладку и обратно.
        onChange={(value) =>
          void navigate({
            search: (prev) => ({ ...prev, tab: TABS.find((item) => item === value) ?? SCHEDULES }),
            replace: true,
          })
        }
        keepMounted={false}
      >
        <Tabs.List mb="lg">
          <Tabs.Tab value={SCHEDULES}>{T.tabSchedules}</Tabs.Tab>
          <Tabs.Tab value={CALENDAR}>{T.tabCalendar}</Tabs.Tab>
          <Tabs.Tab value={ABSENCES}>{T.tabAbsences}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value={SCHEDULES}>
          <WorkSchedulesTab />
        </Tabs.Panel>
        <Tabs.Panel value={CALENDAR}>
          <HolidayCalendarTab />
        </Tabs.Panel>
        <Tabs.Panel value={ABSENCES}>
          <AbsencesTab onCreate={() => setAbsence({ persona: null })} onEdit={(item) => setAbsence({ absence: item })} />
        </Tabs.Panel>
      </Tabs>

      <AbsenceModal target={absence} onClose={() => setAbsence(null)} />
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
