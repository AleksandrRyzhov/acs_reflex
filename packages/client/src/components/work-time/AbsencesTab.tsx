import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { UI_MESSAGES, addDays, daysInclusive, localDateString, type AbsenceItem } from '@reflex/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { absencesApi } from '../../api/work-time';
import { formatDateOnly } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconCalendar, IconChevronDown, IconChevronUp } from '../icons';
import { DepartmentPicker, PersonaPicker } from '../pickers/ScopePickers';
import { AbsenceDeleteConfirm, absenceKindLabel } from './AbsenceModal';

const T = UI_MESSAGES.workTime.absences;

type SortKey = 'persona' | 'date';

/** Текущий месяц: с 1-го по последнее число. */
export function currentMonth(today: string): { from: string; to: string } {
  const from = `${today.slice(0, 8)}01`;
  return { from, to: addDays(`${addDays(from, 31).slice(0, 8)}01`, -1) };
}

const splitIds = (value: string | undefined) => (value ? value.split(',') : []);
const joinIds = (ids: string[]) => (ids.length > 0 ? ids.join(',') : undefined);

export interface AbsencesTabProps {
  onCreate: () => void;
  onEdit: (absence: AbsenceItem) => void;
}

/**
 * Вкладка «Отсутствия» (шаг 152): общий список отпусков и больничных за
 * период. Фильтры — в URL (ссылка «Все отсутствия» из карточки приходит с
 * сотрудником); сортировка — по сотруднику или по дате, на клиенте.
 */
export function AbsencesTab({ onCreate, onEdit }: AbsencesTabProps) {
  const search = useSearch({ from: '/work-time' });
  const navigate = useNavigate({ from: '/work-time' });
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'date', dir: 'asc' });
  const [deleting, setDeleting] = useState<AbsenceItem | null>(null);

  const month = currentMonth(localDateString(new Date()));
  const from = search.from ?? month.from;
  const to = search.to ?? month.to;
  const departments = splitIds(search.departments);
  const personas = splitIds(search.personas);
  // Пока во втором поле нет даты — прошлый период остаётся в запросе.
  const [draftDates, setDraftDates] = useState<[string | null, string | null] | null>(null);

  const params = { from, to, departments: joinIds(departments), personas: joinIds(personas) };
  const absences = useQuery({
    queryKey: queryKeys.absences.list(params),
    queryFn: () => absencesApi.list({ from, to, departments, personas }),
    placeholderData: keepPreviousData,
  });

  const setFilter = (patch: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, tab: 'absences', ...patch }), replace: true });

  const sorted = useMemo(() => {
    const rows = [...(absences.data ?? [])];
    const byDate = (a: AbsenceItem, b: AbsenceItem) => a.dateFrom.localeCompare(b.dateFrom) || a.dateTo.localeCompare(b.dateTo);
    const byPersona = (a: AbsenceItem, b: AbsenceItem) => a.fio.localeCompare(b.fio, 'ru');
    rows.sort((a, b) => {
      const result = sort.key === 'persona' ? byPersona(a, b) || byDate(a, b) : byDate(a, b) || byPersona(a, b);
      return sort.dir === 'asc' ? result : -result;
    });
    return rows;
  }, [absences.data, sort]);

  const toggle = (key: SortKey) =>
    setSort((current) => ({ key, dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc' }));

  const header = (key: SortKey, label: string) => (
    <UnstyledButton className="rx-sort" data-active={sort.key === key || undefined} onClick={() => toggle(key)}>
      {label}
      {sort.key === key && (sort.dir === 'asc' ? <IconChevronUp size={14} stroke={2.25} /> : <IconChevronDown size={14} stroke={2.25} />)}
    </UnstyledButton>
  );

  return (
    <Stack gap="md">
      <Card padding="md">
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <DatePickerInput
            type="range"
            allowSingleDateInRange
            label={T.filterPeriod}
            leftSection={<IconCalendar size={16} />}
            valueFormat="DD.MM.YYYY"
            value={draftDates ?? [from, to]}
            onChange={([nextFrom, nextTo]) => {
              if (nextFrom && nextTo) {
                setDraftDates(null);
                setFilter({ from: nextFrom, to: nextTo });
              } else {
                setDraftDates([nextFrom, nextTo]);
              }
            }}
            onDropdownClose={() => setDraftDates(null)}
          />
          <DepartmentPicker
            label={T.filterDepartments}
            description={T.filterDepartmentsHint}
            placeholder={T.any}
            value={departments}
            onChange={(ids) => setFilter({ departments: joinIds(ids) })}
          />
          <PersonaPicker
            label={T.filterPersonas}
            placeholder={T.filterPersonasPlaceholder}
            value={personas}
            onChange={(ids) => setFilter({ personas: joinIds(ids) })}
          />
        </SimpleGrid>
      </Card>

      {absences.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {absences.isError && (
        <Alert color="red" title={absences.error.message}>
          <Button variant="light" onClick={() => absences.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {absences.isSuccess && absences.data.length === 0 && (
        <EmptyBlock
          icon={<IconCalendar size={22} />}
          title={T.empty}
          description={T.emptyHint}
          action={
            <GatedButton permission="workTime.manage" variant="default" onClick={onCreate}>
              {T.create}
            </GatedButton>
          }
        />
      )}

      {absences.isSuccess && absences.data.length > 0 && (
        <Table.ScrollContainer minWidth={960} type="native">
          <Table striped highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{header('persona', T.columnPersona)}</Table.Th>
                <Table.Th>{T.columnDepartment}</Table.Th>
                <Table.Th w={170}>{T.columnKind}</Table.Th>
                <Table.Th>{header('date', T.columnFrom)}</Table.Th>
                <Table.Th>{T.columnTo}</Table.Th>
                <Table.Th ta="right">{T.columnDays}</Table.Th>
                <Table.Th>{T.columnNote}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {sorted.map((absence) => (
                <Table.Tr key={absence.id}>
                  <Table.Td>
                    {absence.personaDeleted ? (
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm">{absence.fio}</Text>
                        <Badge color="gray">{T.personaDeleted}</Badge>
                      </Group>
                    ) : (
                      <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId: absence.personaId }} />}>
                        {absence.fio}
                      </Anchor>
                    )}
                  </Table.Td>
                  <Table.Td>{absence.departmentName}</Table.Td>
                  <Table.Td>
                    <Badge color="gray" style={{ whiteSpace: 'nowrap' }}>
                      {absenceKindLabel(absence.kind)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{formatDateOnly(absence.dateFrom)}</Table.Td>
                  <Table.Td>{formatDateOnly(absence.dateTo)}</Table.Td>
                  <Table.Td ta="right">{daysInclusive(absence.dateFrom, absence.dateTo)}</Table.Td>
                  <Table.Td maw={240}>
                    {absence.note ? (
                      <Tooltip label={absence.note} multiline maw={360}>
                        <Text size="sm" truncate>
                          {absence.note}
                        </Text>
                      </Tooltip>
                    ) : (
                      <Text size="sm" c="dimmed">
                        {UI_MESSAGES.common.emptyValue}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <GatedButton
                        permission="workTime.manage"
                        size="compact-sm"
                        variant="subtle"
                        disabled={absence.personaDeleted}
                        onClick={() => onEdit(absence)}
                      >
                        {UI_MESSAGES.common.edit}
                      </GatedButton>
                      <GatedButton
                        permission="workTime.manage"
                        size="compact-sm"
                        variant="subtle"
                        color="red"
                        onClick={() => setDeleting(absence)}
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

      <AbsenceDeleteConfirm absence={deleting} onClose={() => setDeleting(null)} />
    </Stack>
  );
}
