import { ActionIcon, Alert, Badge, Button, Card, Center, Group, Loader, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core';
import { dateOnlyToDots, isoWeekday, UI_MESSAGES, type HolidayItem } from '@reflex/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { holidaysApi } from '../../api/work-time';
import { usePermission } from '../../hooks/usePermission';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { ConfirmModal } from '../common/ConfirmModal';
import { EmptyBlock } from '../common/EmptyBlock';
import { GatedButton } from '../common/GatedButton';
import { IconCalendar, IconChevronLeft, IconChevronRight } from '../icons';
import { CalendarMonth, type DayMark } from './CalendarMonth';
import { HolidayModal, type HolidayModalTarget } from './HolidayModal';

const T = UI_MESSAGES.workTime;
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

/**
 * Вкладка «Календарь» (шаг 151): производственный календарь года — 12
 * мини-месяцев (клик по дню — окно этого дня) и список дней таблицей.
 */
export function HolidayCalendarTab() {
  const queryClient = useQueryClient();
  const canManage = usePermission('workTime.manage');
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [target, setTarget] = useState<HolidayModalTarget | null>(null);
  const [deleting, setDeleting] = useState<HolidayItem | null>(null);

  const holidays = useQuery({ queryKey: queryKeys.holidays.year(year), queryFn: () => holidaysApi.list(year) });
  const byDate = useMemo(() => new Map((holidays.data ?? []).map((holiday) => [holiday.date, holiday])), [holidays.data]);

  const addFixed = useMutation({
    mutationFn: () => holidaysApi.addFixed(year),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.holidays.all });
      notify.success(T.fixedHolidaysAdded(result.added));
    },
  });

  const remove = useMutation({
    mutationFn: (date: string) => holidaysApi.remove(date),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.holidays.all });
      notify.success(T.holidayDeleted);
      setTarget(null);
    },
    onSettled: () => setDeleting(null),
  });

  const mark = useCallback((date: string) => calendarMark(date, byDate.get(date)), [byDate]);
  const openDay = useCallback(
    (date: string) => {
      const holiday = byDate.get(date);
      setTarget(holiday ? { holiday } : { date });
    },
    [byDate],
  );

  return (
    <Stack gap="lg">
      <Group justify="space-between" gap="sm">
        <Group gap={4} wrap="nowrap">
          <ActionIcon variant="subtle" color="gray" aria-label={T.previousYear} onClick={() => setYear(year - 1)}>
            <IconChevronLeft />
          </ActionIcon>
          <Title order={3} miw={64} ta="center">
            {year}
          </Title>
          <ActionIcon variant="subtle" color="gray" aria-label={T.nextYear} onClick={() => setYear(year + 1)}>
            <IconChevronRight />
          </ActionIcon>
        </Group>
        <Group gap="sm">
          <GatedButton permission="workTime.manage" variant="subtle" loading={addFixed.isPending} onClick={() => addFixed.mutate()}>
            {T.addFixedHolidays}
          </GatedButton>
          <GatedButton permission="workTime.manage" variant="default" onClick={() => setTarget({ date: null })}>
            {T.addHoliday}
          </GatedButton>
        </Group>
      </Group>

      {holidays.isPending && (
        <Center py="xl">
          <Loader />
        </Center>
      )}

      {holidays.isError && (
        <Alert color="red" title={holidays.error.message}>
          <Button variant="light" onClick={() => holidays.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      )}

      {holidays.isSuccess && (
        <>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }} spacing="md">
            {MONTHS.map((month) => (
              <Card key={month} padding="sm">
                <CalendarMonth
                  month={`${year}-${String(month).padStart(2, '0')}-01`}
                  mark={mark}
                  withYear={false}
                  onDayClick={canManage ? openDay : undefined}
                />
              </Card>
            ))}
          </SimpleGrid>

          <Stack gap="sm">
            <Text fw={600}>{T.holidaysTitle(year)}</Text>
            {holidays.data.length === 0 ? (
              <EmptyBlock icon={<IconCalendar size={22} />} title={T.holidaysEmpty} description={T.holidaysEmptyHint} />
            ) : (
              <Table.ScrollContainer minWidth={640} type="native">
                <Table striped highlightOnHover verticalSpacing="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{T.columnDate}</Table.Th>
                      <Table.Th>{T.columnHolidayKind}</Table.Th>
                      <Table.Th>{T.columnHolidayName}</Table.Th>
                      <Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {holidays.data.map((holiday) => (
                      <Table.Tr key={holiday.date}>
                        <Table.Td>
                          <Text size="sm" span>
                            {dateOnlyToDots(holiday.date)}
                          </Text>{' '}
                          <Text size="sm" c="dimmed" span>
                            {UI_MESSAGES.weekdays.short[isoWeekday(holiday.date)]}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Badge color={holiday.kind === 'holiday' ? 'red' : holiday.kind === 'short' ? 'orange' : 'brand'}>
                            {T.holidayKindBadges[holiday.kind]}
                          </Badge>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{holiday.name}</Text>
                          {holiday.kind === 'workday' && holiday.replacesWeekday !== null && (
                            <Text size="xs" c="dimmed">
                              {T.replacesLine(UI_MESSAGES.weekdays.full[holiday.replacesWeekday - 1]!)}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Group gap={4} justify="flex-end" wrap="nowrap">
                            <GatedButton
                              permission="workTime.manage"
                              size="compact-sm"
                              variant="subtle"
                              onClick={() => setTarget({ holiday })}
                            >
                              {UI_MESSAGES.common.edit}
                            </GatedButton>
                            <GatedButton
                              permission="workTime.manage"
                              size="compact-sm"
                              variant="subtle"
                              color="red"
                              onClick={() => setDeleting(holiday)}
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
          </Stack>
        </>
      )}

      <HolidayModal target={target} onClose={() => setTarget(null)} onDelete={setDeleting} />

      <ConfirmModal
        opened={deleting !== null}
        title={T.holidayDeleteTitle}
        message={deleting ? T.holidayDeleteMessage(dateOnlyToDots(deleting.date), deleting.name) : ''}
        confirmLabel={UI_MESSAGES.common.delete}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.date)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

/** День в календаре года: тон по виду записи; суббота и воскресенье без записи — приглушённые. */
function calendarMark(date: string, holiday: HolidayItem | undefined): DayMark {
  if (!holiday) return { tone: isoWeekday(date) >= 5 ? 'weekend' : 'none' };
  switch (holiday.kind) {
    case 'holiday':
      return { tone: 'holiday', tooltip: holiday.name };
    case 'short':
      return { tone: 'short', tooltip: holiday.name };
    case 'workday':
      return {
        tone: 'work',
        transfer: true,
        tooltip:
          holiday.replacesWeekday === null
            ? holiday.name
            : `${holiday.name} · ${T.dayTooltipTransfer(T.weekdaysAccusative[holiday.replacesWeekday - 1]!)}`,
      };
  }
}
