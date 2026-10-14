import { ActionIcon, Alert, Anchor, Badge, Button, Group, Menu, Skeleton, Stack, Text } from '@mantine/core';
import {
  REPORT_CATALOG,
  UI_MESSAGES,
  addDays,
  daysInclusive,
  localDateString,
  type AbsenceItem,
  type PersonaDetail,
} from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { absencesApi } from '../../api/work-time';
import { usePermission } from '../../hooks/usePermission';
import { PermissionGate } from '../PermissionGate';
import { queryKeys } from '../../lib/query-keys';
import { GatedButton } from '../common/GatedButton';
import { SectionCard } from '../common/SectionCard';
import { IconCalendar, IconClock, IconDots, IconPencil, IconTrash } from '../icons';
import { AbsenceDeleteConfirm, AbsenceModal, absenceKindLabel, absencePeriod, type AbsenceModalTarget } from './AbsenceModal';
import { WorkScheduleAssignment } from './WorkScheduleAssignment';

const T = UI_MESSAGES.workTime.absences;

/** Сколько ближайших отсутствий в карточке; остальные — на вкладке. */
const NEAREST_LIMIT = 5;
/** Насколько вперёд смотреть: год (период списка — не больше 366 дней). */
const LOOKAHEAD_DAYS = 365;
/** Высота заглушки, пока грузится: блок не прыгает. */
const SKELETON_HEIGHT = 120;

/**
 * Справочные блоки карточки сотрудника (шаг 152): «Рабочее время» (график и
 * история назначений) и «Отсутствия» (текущие и ближайшие). Под правом
 * `workTime.view` — карточка подключает их через `PermissionGate`.
 */
export function PersonaWorkTimeBlocks({ persona }: { persona: PersonaDetail }) {
  return (
    <>
      <SectionCard title={UI_MESSAGES.workTime.assignment.blockTitle} icon={<IconClock size={16} />}>
        <WorkScheduleAssignment owner={{ kind: 'persona', id: persona.id }} />
        <PermissionGate permission={REPORT_CATALOG.timesheetDays.permission}>
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link
                {...props}
                to="/reports/$reportType"
                params={{ reportType: 'timesheetDays' }}
                search={{ personas: persona.id, period: 'thisMonth' }}
              />
            )}
          >
            {UI_MESSAGES.workTime.assignment.timesheetLink}
          </Anchor>
        </PermissionGate>
      </SectionCard>
      <PersonaAbsencesBlock persona={persona} />
    </>
  );
}

function PersonaAbsencesBlock({ persona }: { persona: PersonaDetail }) {
  const [modal, setModal] = useState<AbsenceModalTarget | null>(null);
  const [deleting, setDeleting] = useState<AbsenceItem | null>(null);
  const canManage = usePermission('workTime.manage');
  const today = localDateString(new Date());

  // Текущие и будущие: список отдаёт всё, что задевает период, — идущее сейчас тоже.
  const absences = useQuery({
    queryKey: queryKeys.absences.persona(persona.id),
    queryFn: () => absencesApi.list({ from: today, to: addDays(today, LOOKAHEAD_DAYS), personas: [persona.id] }),
  });

  const fixedPersona = { id: persona.id, fio: persona.fio };
  // «Все отсутствия» — тот же горизонт, что у блока: иначе будущие за пределами месяца не видны.

  return (
    <SectionCard title={T.blockTitle} icon={<IconCalendar size={16} />}>
      {absences.isPending && <Skeleton h={SKELETON_HEIGHT} radius="md" />}

      {absences.isError && (
        <Alert color="red" title={absences.error.message}>
          <Button variant="light" onClick={() => absences.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {absences.isSuccess && absences.data.length === 0 && (
        <Text size="sm" c="dimmed">
          {T.blockEmpty}
        </Text>
      )}

      {absences.isSuccess && absences.data.length > 0 && (
        <div className="rx-id-list">
          {absences.data.slice(0, NEAREST_LIMIT).map((absence) => (
            <div key={absence.id} className="rx-id-row">
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Group gap={8} wrap="nowrap">
                  <Badge color="gray" style={{ flexShrink: 0 }}>
                    {absenceKindLabel(absence.kind)}
                  </Badge>
                  <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                    {T.daysCount(daysInclusive(absence.dateFrom, absence.dateTo))}
                  </Text>
                </Group>
                <Text size="sm" truncate>
                  {absencePeriod(absence)}
                </Text>
              </Stack>
              {canManage && (
                <Menu position="bottom-end" withinPortal>
                  <Menu.Target>
                    <ActionIcon variant="subtle" color="gray" aria-label={T.menuActions}>
                      <IconDots size={18} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconPencil size={16} />} onClick={() => setModal({ absence })}>
                      {UI_MESSAGES.common.edit}
                    </Menu.Item>
                    <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={() => setDeleting(absence)}>
                      {UI_MESSAGES.common.delete}
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>
              )}
            </div>
          ))}
        </div>
      )}

      <Group justify="space-between" gap="xs">
        <Anchor
          size="sm"
          renderRoot={(props) => (
            <Link {...props} to="/work-time" search={{ tab: 'absences', personas: persona.id, from: today, to: addDays(today, LOOKAHEAD_DAYS) }} />
          )}
        >
          {T.all}
        </Anchor>
        <GatedButton permission="workTime.manage" variant="default" onClick={() => setModal({ persona: fixedPersona })}>
          {T.add}
        </GatedButton>
      </Group>

      <AbsenceModal target={modal} onClose={() => setModal(null)} />
      <AbsenceDeleteConfirm absence={deleting} onClose={() => setDeleting(null)} />
    </SectionCard>
  );
}
