import { addDays, isoWeekday, zonedDateString, zonedInstant } from '../time/zoned';

/**
 * Когда запускать отчёт по расписанию (шаг 166, ADR-0032, п. 5). Чистые
 * функции: местное время — в поясе сервера через `zoned.ts`, без библиотек.
 */

export const REPORT_DELIVERY_FREQUENCIES = ['daily', 'monthly'] as const;
export type ReportDeliveryFrequency = (typeof REPORT_DELIVERY_FREQUENCIES)[number];

/** Что нужно для расчёта: частота, дни недели (1 — понедельник … 7 — воскресенье), день месяца, минута суток. */
export interface ReportDeliverySchedule {
  readonly frequency: ReportDeliveryFrequency;
  readonly weekdays: readonly number[];
  /** Только у `monthly`, 1..28. */
  readonly dayOfMonth: number | null;
  /** Минута местных суток, 0..1439. */
  readonly timeMinute: number;
  /**
   * С какого момента действует расписание — создание или последнее изменение
   * рассылки. Плановый момент до него не выполняется: «вчерашняя» отправка
   * не уходит сразу после создания.
   */
  readonly since: Date;
}

/** Дальше этого назад и вперёд не ищем: ежемесячная повторяется не реже раза в 31 день. */
const SEARCH_DAYS = 62;

/** Подходит ли местная дата `ГГГГ-ММ-ДД` расписанию. */
function matchesDate(schedule: ReportDeliverySchedule, date: string): boolean {
  if (schedule.frequency === 'monthly') return Number(date.slice(8, 10)) === schedule.dayOfMonth;
  // isoWeekday: 0 — понедельник; в расписании 1 — понедельник.
  return schedule.weekdays.includes(isoWeekday(date) + 1);
}

/**
 * Следующий плановый момент строго после `after`; `null` — расписание пустое
 * (ежедневная без дней недели не сохраняется, но функция не падает).
 */
export function nextRun(schedule: ReportDeliverySchedule, after: Date, timeZone: string): Date | null {
  const today = zonedDateString(after, timeZone);
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const date = addDays(today, offset);
    if (!matchesDate(schedule, date)) continue;
    const moment = zonedInstant(date, schedule.timeMinute, timeZone);
    if (moment.getTime() > after.getTime()) return moment;
  }
  return null;
}

/**
 * Плановый момент, который пора выполнить: последний наступивший (≤ `now`) и
 * ещё не выполненный (позже `lastRunAt` и позже `since`), иначе `null`.
 * Сколько он опоздал — решает вызывающий (пропуск старше 3 ч).
 */
export function dueRun(
  schedule: ReportDeliverySchedule,
  lastRunAt: Date | null,
  now: Date,
  timeZone: string,
): Date | null {
  const today = zonedDateString(now, timeZone);
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const date = addDays(today, -offset);
    if (!matchesDate(schedule, date)) continue;
    const moment = zonedInstant(date, schedule.timeMinute, timeZone);
    if (moment.getTime() > now.getTime()) continue;
    const done = Math.max(lastRunAt?.getTime() ?? -Infinity, schedule.since.getTime());
    return moment.getTime() > done ? moment : null;
  }
  return null;
}
