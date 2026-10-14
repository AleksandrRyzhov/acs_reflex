/**
 * Графики работы (шаг 148, ADR-0031, п. 1–2) — когда сотрудник **должен**
 * работать. Не путать с расписаниями доступа (`schedules/`): «пускать
 * 7:00–22:00» — не «работает 9:00–18:00».
 *
 * `planDay` — одна функция на сервер (табель) и клиент (предпросмотр
 * календаря): смена на дату не должна считаться в двух местах по-разному.
 */

import { daysInclusive, isoWeekday } from '../time/zoned';

export const WORK_SCHEDULE_KINDS = ['weekly', 'cycle', 'flexible'] as const;
export type WorkScheduleKind = (typeof WORK_SCHEDULE_KINDS)[number];

export const WORK_CALCULATIONS = ['firstLast', 'intervals'] as const;
export type WorkCalculation = (typeof WORK_CALCULATIONS)[number];

/** Дней в цикле — от и до (ADR-0031, п. 1). */
export const WORK_CYCLE_MIN_LENGTH = 2;
export const WORK_CYCLE_MAX_LENGTH = 28;

/** Допуск опоздания и раннего ухода — до двух часов. */
export const WORK_TOLERANCE_MAX_MINUTES = 120;

export interface WorkDayDefinition {
  /** weekly/flexible: 1 = Пн … 7 = Вс; cycle: 1..cycleLength. */
  readonly dayIndex: number;
  readonly isWorking: boolean;
  /** 0..1439; у flexible всегда null. */
  readonly startMinute: number | null;
  /** 1..1440 (у flexible — норма). */
  readonly durationMinutes: number | null;
  /** 0..duration. */
  readonly breakMinutes: number;
}

export interface WorkScheduleDefinition {
  readonly kind: WorkScheduleKind;
  /** 2..28 у cycle. */
  readonly cycleLength: number | null;
  /** ГГГГ-ММ-ДД — день №1 цикла. */
  readonly cycleAnchor: string | null;
  readonly lateToleranceMinutes: number;
  readonly earlyToleranceMinutes: number;
  readonly calculation: WorkCalculation;
  readonly respectHolidays: boolean;
  readonly days: readonly WorkDayDefinition[];
}

export type PlannedDay =
  | {
      readonly kind: 'shift';
      readonly date: string;
      readonly startMinute: number;
      readonly durationMinutes: number;
      readonly breakMinutes: number;
    }
  // flexible: только норма, без времени начала — опоздания не считаются.
  | { readonly kind: 'norm'; readonly date: string; readonly normMinutes: number; readonly breakMinutes: number }
  | { readonly kind: 'dayOff'; readonly date: string };

/**
 * Что график планирует на местную дату. Праздники — шаг 149 добавит параметр.
 *
 * Смена, которая кончается на следующий день (`startMinute + durationMinutes
 * > 1440`), — всё равно смена **этой** даты: смена относится к дню начала
 * (ADR-0031, п. 2).
 */
export function planDay(schedule: WorkScheduleDefinition, date: string): PlannedDay {
  const day = schedule.days.find((candidate) => candidate.dayIndex === dayIndexFor(schedule, date));
  if (!day || !day.isWorking || day.durationMinutes === null) return { kind: 'dayOff', date };

  if (schedule.kind === 'flexible' || day.startMinute === null) {
    return { kind: 'norm', date, normMinutes: day.durationMinutes, breakMinutes: day.breakMinutes };
  }
  return {
    kind: 'shift',
    date,
    startMinute: day.startMinute,
    durationMinutes: day.durationMinutes,
    breakMinutes: day.breakMinutes,
  };
}

/** Номер дня графика для даты: день недели или день цикла. */
function dayIndexFor(schedule: WorkScheduleDefinition, date: string): number {
  // isoWeekday — 0 = Пн; дни графика — с 1. Обе функции дат считают в UTC:
  // часовой пояс машины день не сдвигает.
  if (schedule.kind !== 'cycle') return isoWeekday(date) + 1;
  if (schedule.cycleLength === null || schedule.cycleAnchor === null) {
    throw new Error('Cycle schedule without cycleLength or cycleAnchor');
  }
  // Математический остаток: даты до опорной тоже попадают в 1..N.
  return mod(daysInclusive(schedule.cycleAnchor, date) - 1, schedule.cycleLength) + 1;
}

function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}
