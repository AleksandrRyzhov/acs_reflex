import { isoWeekday, zonedDateString, zonedMinuteOfDay } from '../time/zoned';
import type { IntervalLike } from './intervals';

/**
 * Попадает ли момент в расписание — «когда активно» правила рассылки (шаг 164).
 * Время — местное в поясе `timeZone`: интервал «пн 09:00–18:00» — по часам
 * объекта. Начало включительно, конец — нет: в 18:00 интервал уже закрыт.
 *
 * Интервал всегда внутри одних суток (CHECK `start_minute < end_minute`),
 * поэтому «ночь» расписание задаёт двумя интервалами — «пн 22:00–24:00» и
 * «вт 00:00–06:00»; здесь склеивать нечего.
 */
export function isInsideSchedule(intervals: readonly IntervalLike[], instant: Date, timeZone: string): boolean {
  const weekday = isoWeekday(zonedDateString(instant, timeZone)) + 1;
  const minute = zonedMinuteOfDay(instant, timeZone);
  return intervals.some(
    (interval) => interval.weekday === weekday && interval.startMinute <= minute && minute < interval.endMinute,
  );
}
