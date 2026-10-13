import { addDays, daysInclusive, isoWeekday, zonedDateString, zonedDayStart } from '../time/zoned';
import type { ReportPeriodKind } from './params';

/** Период отчёта: даты включительно и границы `[fromInstant, toInstant)` в поясе сервера. */
export interface ResolvedReportPeriod {
  /** 'ГГГГ-ММ-ДД', включительно. */
  readonly from: string;
  readonly to: string;
  readonly fromInstant: Date;
  /** Начало дня после `to` — исключительно. */
  readonly toInstant: Date;
}

export interface ReportPeriodQuery {
  readonly period: ReportPeriodKind;
  readonly from?: string;
  readonly to?: string;
}

/**
 * Даты периода в поясе `timeZone` (ADR-0029, п. 2). Неделя — с понедельника.
 * «Эта неделя» и «этот месяц» — по сегодня включительно: проходов из будущего
 * не бывает, а табелю будущие дни дали бы пустые «прогулы».
 * `custom` без дат отбивает `reportQuerySchema`; здесь это ошибка вызова.
 */
export function resolveReportPeriod(query: ReportPeriodQuery, now: Date, timeZone: string): ResolvedReportPeriod {
  const today = zonedDateString(now, timeZone);
  const [from, to] = periodDates(query, today);
  return { from, to, fromInstant: zonedDayStart(from, timeZone), toInstant: zonedDayStart(addDays(to, 1), timeZone) };
}

/** Длина периода в днях, включительно, — для `maxPeriodDays`. */
export function reportPeriodDays(period: Pick<ResolvedReportPeriod, 'from' | 'to'>): number {
  return daysInclusive(period.from, period.to);
}

function periodDates(query: ReportPeriodQuery, today: string): [string, string] {
  switch (query.period) {
    case 'today':
      return [today, today];
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      return [yesterday, yesterday];
    }
    case 'thisWeek':
      return [addDays(today, -isoWeekday(today)), today];
    case 'lastWeek': {
      const monday = addDays(today, -isoWeekday(today) - 7);
      return [monday, addDays(monday, 6)];
    }
    case 'thisMonth':
      return [`${today.slice(0, 7)}-01`, today];
    case 'lastMonth': {
      const lastDay = addDays(`${today.slice(0, 7)}-01`, -1);
      return [`${lastDay.slice(0, 7)}-01`, lastDay];
    }
    case 'custom':
      if (!query.from || !query.to) throw new Error('A custom report period needs both dates');
      return [query.from, query.to];
  }
}
