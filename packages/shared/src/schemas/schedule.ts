import { z } from 'zod';
import { findIntervalIssues, formatTimeOfDay } from '../schedules/intervals';
import { directoryNameSchema } from './common';

/**
 * Интервал расписания в пределах одного дня недели.
 * `start < end` проверяется здесь, а не в БД: иначе такой интервал
 * дойдёт до CHECK и превратится в ошибку 500 вместо 400.
 */
export const scheduleIntervalSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    startMinute: z.number().int().min(0).max(1440),
    endMinute: z.number().int().min(0).max(1440),
  })
  .refine((interval) => interval.startMinute < interval.endMinute, {
    message: 'Начало должно быть раньше конца',
    path: ['endMinute'],
  });

export type ScheduleInterval = z.infer<typeof scheduleIntervalSchema>;

/**
 * Создание и изменение расписания — одна схема на оба случая:
 * расписание всегда сохраняется целиком (полная замена интервалов).
 */
export const saveScheduleSchema = z
  .object({
    name: directoryNameSchema,
    description: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => value || null),
    intervals: z.array(scheduleIntervalSchema).max(56),
  })
  .superRefine((schedule, ctx) => {
    for (const issue of findIntervalIssues(schedule.intervals)) {
      const message =
        issue.kind === 'overlap'
          ? overlapMessage(schedule.intervals[issue.otherIndex!]!)
          : 'Не больше 8 интервалов в день';
      ctx.addIssue({ code: 'custom', path: ['intervals', issue.index, issue.field], message });
    }
  });

function overlapMessage(other: ScheduleInterval): string {
  return `Пересекается с интервалом ${formatTimeOfDay(other.startMinute)}–${formatTimeOfDay(other.endMinute)}`;
}

export type SaveScheduleDto = z.infer<typeof saveScheduleSchema>;

/** Расписание в списке. */
export interface ScheduleListItem {
  id: string;
  name: string;
  description: string | null;
  intervalCount: number;
  /** В скольких группах доступа используется расписание — объясняет, почему его нельзя удалить. */
  accessGroupCount: number;
  updatedAt: string;
}

/** Расписание с интервалами (карточка/форма). */
export interface ScheduleDetail {
  id: string;
  name: string;
  description: string | null;
  intervals: ScheduleInterval[];
  accessGroupCount: number;
  createdAt: string;
  updatedAt: string;
}
