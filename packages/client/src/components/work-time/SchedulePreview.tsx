import { Alert, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import {
  formatTimeOfDay,
  MINUTES_PER_DAY,
  planDay,
  UI_MESSAGES,
  type HolidayItem,
  type PlannedDay,
  type WorkScheduleDefinition,
} from '@reflex/shared';
import { useQueries } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useCallback, useMemo } from 'react';
import { holidaysApi } from '../../api/work-time';
import { queryKeys } from '../../lib/query-keys';
import { CalendarMonth, monthDates, type DayMark } from './CalendarMonth';

const T = UI_MESSAGES.workTime;

export interface SchedulePreviewProps {
  /** `null` — график ещё не на что положить (цикл без первого дня). */
  definition: WorkScheduleDefinition | null;
}

/**
 * Предпросмотр графика на два месяца (шаг 151): текущий и следующий. Каждый
 * день считает `planDay` из shared — та же функция, что у сервера в табеле;
 * с сервера — только праздники нужных лет.
 */
export function SchedulePreview({ definition }: SchedulePreviewProps) {
  const months = useMemo(() => {
    const current = dayjs().startOf('month');
    return [current.format('YYYY-MM-DD'), current.add(1, 'month').format('YYYY-MM-DD')];
  }, []);
  const years = [...new Set(months.map((month) => Number(month.slice(0, 4))))];

  // combine — одна карта на все годы; пересобирается, только когда меняются данные запросов.
  const holidays = useQueries({
    queries: years.map((year) => ({ queryKey: queryKeys.holidays.year(year), queryFn: () => holidaysApi.list(year) })),
    combine: combineHolidays,
  });

  const plan = useCallback(
    (date: string): PlannedDay | null => (definition ? planDay(definition, date, holidays.get(date) ?? null) : null),
    [definition, holidays],
  );
  const mark = useCallback((date: string) => dayMark(plan(date), holidays.get(date)), [plan, holidays]);

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Text fw={600}>{T.previewTitle}</Text>
        <Text size="xs" c="dimmed">
          {T.previewHint}
        </Text>
      </Stack>

      {definition === null && (
        <Alert variant="light" color="gray">
          {T.previewNoAnchor}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 1 }} spacing="lg">
        {months.map((month) => {
          const totals = monthTotals(monthDates(month).map(plan));
          return (
            <CalendarMonth
              key={month}
              month={month}
              mark={mark}
              footer={
                <Text size="sm" c="dimmed">
                  {T.monthTotals(totals.days, totals.minutes)}
                </Text>
              }
            />
          );
        })}
      </SimpleGrid>

      <Group gap="md" className="rx-wt-legend">
        <LegendItem tone="work" label={T.legendWork} />
        <LegendItem tone="holiday" label={T.legendHoliday} />
        <LegendItem tone="short" label={T.legendShort} />
        <LegendItem tone="work" transfer label={T.legendTransfer} />
      </Group>
    </Stack>
  );
}

function LegendItem({ tone, transfer, label }: { tone: DayMark['tone']; transfer?: boolean; label: string }) {
  return (
    <Group gap={6} wrap="nowrap">
      <span className="rx-wt-swatch" data-tone={tone} data-transfer={transfer || undefined} />
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Group>
  );
}

/** Вне компонента: стабильная ссылка — TanStack Query не пересобирает результат без новых данных. */
function combineHolidays(results: readonly { data?: HolidayItem[] }[]): Map<string, HolidayItem> {
  return new Map(results.flatMap((result) => result.data ?? []).map((holiday) => [holiday.date, holiday]));
}

/** Рабочих дней и чистых минут (без перерыва) за месяц. */
function monthTotals(days: readonly (PlannedDay | null)[]): { days: number; minutes: number } {
  let count = 0;
  let minutes = 0;
  for (const day of days) {
    if (day?.kind === 'shift') {
      count += 1;
      minutes += day.durationMinutes - day.breakMinutes;
    } else if (day?.kind === 'norm') {
      count += 1;
      minutes += day.normMinutes - day.breakMinutes;
    }
  }
  return { days: count, minutes };
}

/** Часы для клетки: «9», «18», «8:30». */
function hourLabel(minutes: number): string {
  return minutes % 60 === 0 ? String(minutes / 60) : formatTimeOfDay(minutes).replace(/^0/, '');
}

function dayMark(planned: PlannedDay | null, holiday: HolidayItem | undefined): DayMark {
  if (planned === null) return { tone: 'none' };
  if (planned.kind === 'holiday') return { tone: 'holiday', tooltip: holiday?.name };
  if (planned.kind === 'dayOff') return { tone: 'off', tooltip: holiday?.name };

  const transfer = holiday?.kind === 'workday';
  const tooltips: string[] = [];
  let label: string;
  if (planned.kind === 'shift') {
    const end = planned.startMinute + planned.durationMinutes;
    const nextDay = end > MINUTES_PER_DAY || planned.durationMinutes === MINUTES_PER_DAY;
    // Через полночь — только начало и стрелка: «08→».
    label = nextDay ? `${formatTimeOfDay(planned.startMinute).slice(0, 2)}→` : `${hourLabel(planned.startMinute)}–${hourLabel(end)}`;
    tooltips.push(T.dayTooltipShift(formatTimeOfDay(planned.startMinute), formatTimeOfDay(end % MINUTES_PER_DAY), nextDay));
  } else {
    label = T.normMark(planned.normMinutes);
  }
  if (planned.shortened) {
    label = T.shortenedMark;
    tooltips.push(T.dayTooltipShortened);
  }
  if (transfer && holiday.replacesWeekday !== null) {
    tooltips.push(T.dayTooltipTransfer(T.weekdaysAccusative[holiday.replacesWeekday - 1]!));
  }
  if (holiday && holiday.kind !== 'workday') tooltips.unshift(holiday.name);

  return { tone: planned.shortened ? 'short' : 'work', transfer, label, tooltip: tooltips.join(' · ') };
}
