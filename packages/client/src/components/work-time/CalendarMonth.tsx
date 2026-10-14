import { Stack, Text, Tooltip } from '@mantine/core';
import { Month } from '@mantine/dates';
import dayjs from 'dayjs';
import { useMemo, type ReactNode } from 'react';

/** Как выглядит день: тон заливки (`rx-wt-day[data-tone]`), подпись мелко и подсказка. */
export interface DayMark {
  tone: 'work' | 'off' | 'holiday' | 'short' | 'weekend' | 'none';
  /** Рабочий перенос — заливка и точка. */
  transfer?: boolean;
  label?: string;
  tooltip?: string;
}

export interface CalendarMonthProps {
  /** Первое число месяца, ГГГГ-ММ-ДД. */
  month: string;
  mark: (date: string) => DayMark;
  /** Задан — день кликабелен (календарь праздников); нет — месяц только для чтения. */
  onDayClick?: (date: string) => void;
  /** Название месяца с годом («октябрь 2026») или без («январь») — у 12 месяцев одного года. */
  withYear?: boolean;
  footer?: ReactNode;
}

/** Все даты месяца, ГГГГ-ММ-ДД. */
export function monthDates(month: string): string[] {
  const first = dayjs(month).startOf('month');
  return Array.from({ length: first.daysInMonth() }, (_, index) => first.add(index, 'day').format('YYYY-MM-DD'));
}

/**
 * Месяц с раскрашенными днями (шаг 151): предпросмотр графика и
 * производственный календарь. Цвета — классами `rx-wt-*` в theme.css, своих
 * выходных Mantine (красные числа) нет: праздник и выходной различает тон.
 */
export function CalendarMonth({ month, mark, onDayClick, withYear = true, footer }: CalendarMonthProps) {
  const marks = useMemo(() => new Map(monthDates(month).map((date) => [date, mark(date)])), [month, mark]);
  const title = dayjs(month).locale('ru').format(withYear ? 'MMMM YYYY' : 'MMMM');

  return (
    <Stack gap={6}>
      <Text size="sm" fw={600} tt="capitalize">
        {title}
      </Text>
      <Month
        month={month}
        className="rx-wt-month"
        static={!onDayClick}
        fullWidth
        hideOutsideDates
        weekendDays={[]}
        getDayProps={(date) => {
          const dayMark = marks.get(date);
          return {
            className: 'rx-wt-day',
            'data-tone': dayMark?.tone ?? 'none',
            'data-transfer': dayMark?.transfer ? true : undefined,
            onClick: onDayClick ? () => onDayClick(date) : undefined,
          };
        }}
        renderDay={(date) => {
          const dayMark = marks.get(date);
          const content = (
            <div className="rx-wt-day-inner">
              <span>{Number(date.slice(8, 10))}</span>
              {dayMark?.label && <span className="rx-wt-day-label">{dayMark.label}</span>}
            </div>
          );
          return dayMark?.tooltip ? (
            <Tooltip label={dayMark.tooltip} openDelay={200}>
              {content}
            </Tooltip>
          ) : (
            content
          );
        }}
      />
      {footer}
    </Stack>
  );
}
