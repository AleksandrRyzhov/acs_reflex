import {
  formatTimeOfDay,
  parseTimeOfDay,
  type ScheduleDetail,
  type ScheduleInterval,
  type SaveScheduleDto,
} from '@reflex/shared';

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const WEEKDAY_LABEL_INDEX: Record<Weekday, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  7: 6,
};

/** Будни — цель «Копировать на будни» в меню дня. */
export const WEEKDAYS_MON_FRI: readonly Weekday[] = [1, 2, 3, 4, 5];

export interface FormInterval {
  /** Только для React key — на сервер не уходит. */
  key: string;
  start: string;
  end: string;
}

export type FormDays = Record<Weekday, FormInterval[]>;

export interface ScheduleFormValues {
  name: string;
  description: string;
  days: FormDays;
}

function newKey(): string {
  return crypto.randomUUID();
}

export function emptyFormDays(): FormDays {
  return { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
}

/** ScheduleDetail с сервера → значения формы (открытие существующего расписания). */
export function scheduleToFormValues(schedule: ScheduleDetail): ScheduleFormValues {
  const days = emptyFormDays();
  // Интервалы сортируются по времени начала — порядок в ответе сервера
  // не гарантирован, а на экране день должен идти по возрастанию времени.
  const sorted = [...schedule.intervals].sort((a, b) => a.startMinute - b.startMinute);
  for (const interval of sorted) {
    days[interval.weekday as Weekday].push({
      key: newKey(),
      start: formatTimeOfDay(interval.startMinute),
      end: formatTimeOfDay(interval.endMinute),
    });
  }
  return { name: schedule.name, description: schedule.description ?? '', days };
}

export function emptyFormValues(): ScheduleFormValues {
  return { name: '', description: '', days: emptyFormDays() };
}

/**
 * Индекс интервала в собранном плоском массиве → место на экране.
 * По этой карте раскладываются и клиентские (`findIntervalIssues`),
 * и серверные (`fieldErrors: intervals.<i>.startMinute`) ошибки —
 * см. примечание к шагу 53: карта должна строиться той же функцией,
 * что собирает массив, иначе порядок может разойтись.
 */
export interface IntervalLocation {
  weekday: Weekday;
  index: number;
  key: string;
}

export interface BuiltIntervals {
  /** В фиксированном порядке: дни с 1 по 7, внутри дня — порядок на экране. */
  intervals: ScheduleInterval[];
  /** intervals[i] относится к days[locations[i].weekday][locations[i].index]. */
  locations: IntervalLocation[];
  /** Интервалы, чьё время не разобралось parseTimeOfDay — их не включили в intervals. */
  invalid: IntervalLocation[];
}

/** Собирает плоский массив intervals для отправки и карту для раскладки ошибок. */
export function buildIntervals(days: FormDays): BuiltIntervals {
  const intervals: ScheduleInterval[] = [];
  const locations: IntervalLocation[] = [];
  const invalid: IntervalLocation[] = [];

  for (const weekday of WEEKDAYS) {
    days[weekday].forEach((interval, index) => {
      const startMinute = parseTimeOfDay(interval.start);
      const endMinute = parseTimeOfDay(interval.end);
      const location: IntervalLocation = { weekday, index, key: interval.key };

      if (startMinute === null || endMinute === null) {
        invalid.push(location);
        return;
      }

      intervals.push({ weekday, startMinute, endMinute });
      locations.push(location);
    });
  }

  return { intervals, locations, invalid };
}

export function toSaveDto(values: ScheduleFormValues, intervals: ScheduleInterval[]): SaveScheduleDto {
  return {
    name: values.name,
    description: values.description || null,
    intervals,
  };
}

/** Путь поля формы (`days.3.2.start`) для строки ошибки интервала по его расположению. */
export function fieldPath(location: IntervalLocation, field: 'start' | 'end'): string {
  return `days.${location.weekday}.${location.index}.${field}`;
}
