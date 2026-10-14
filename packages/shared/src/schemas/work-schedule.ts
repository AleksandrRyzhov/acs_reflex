import { z } from 'zod';
import { MINUTES_PER_DAY } from '../schedules/intervals';
import {
  WORK_CALCULATIONS,
  WORK_CYCLE_MAX_LENGTH,
  WORK_CYCLE_MIN_LENGTH,
  WORK_SCHEDULE_KINDS,
  WORK_TOLERANCE_MAX_MINUTES,
  type WorkScheduleDefinition,
} from '../work-time/schedule';
import { dateOnlySchema, directoryNameSchema } from './common';

/** День графика. Согласованность полей — в `superRefine` графика: правила зависят от вида. */
const workDaySchema = z.object({
  dayIndex: z.number().int().min(1).max(WORK_CYCLE_MAX_LENGTH),
  isWorking: z.boolean(),
  startMinute: z.number().int().min(0).max(MINUTES_PER_DAY - 1).nullable(),
  durationMinutes: z.number().int().min(1).max(MINUTES_PER_DAY).nullable(),
  breakMinutes: z.number().int().min(0).max(MINUTES_PER_DAY),
});

const toleranceSchema = z.number().int().min(0).max(WORK_TOLERANCE_MAX_MINUTES);

/**
 * Создание и изменение графика работы (шаг 148) — одна схема: график
 * сохраняется целиком, дни заменяются полностью.
 *
 * Все правила здесь, а не только в CHECK БД: иначе нарушение дошло бы до
 * Postgres и стало ошибкой 500 вместо подсвеченного поля формы.
 */
export const saveWorkScheduleSchema = z
  .object({
    name: directoryNameSchema,
    kind: z.enum(WORK_SCHEDULE_KINDS),
    cycleLength: z.number().int().min(WORK_CYCLE_MIN_LENGTH).max(WORK_CYCLE_MAX_LENGTH).nullish(),
    cycleAnchor: dateOnlySchema.nullish(),
    lateToleranceMinutes: toleranceSchema,
    earlyToleranceMinutes: toleranceSchema,
    calculation: z.enum(WORK_CALCULATIONS).default('firstLast'),
    respectHolidays: z.boolean(),
    days: z.array(workDaySchema).max(WORK_CYCLE_MAX_LENGTH),
  })
  .superRefine((schedule, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });

    let expectedDays: number;
    if (schedule.kind === 'cycle') {
      if (schedule.cycleLength == null) issue(['cycleLength'], 'Укажите длину цикла');
      if (schedule.cycleAnchor == null) issue(['cycleAnchor'], 'Укажите дату первого дня цикла');
      if (schedule.cycleLength == null) return;
      expectedDays = schedule.cycleLength;
    } else {
      expectedDays = 7;
    }

    if (schedule.days.length !== expectedDays) {
      issue(['days'], `Нужно ровно ${expectedDays} дней`);
    }

    const seen = new Set<number>();
    schedule.days.forEach((day, index) => {
      const at = (field: string) => ['days', index, field];

      if (day.dayIndex > expectedDays) {
        issue(at('dayIndex'), `Номер дня — от 1 до ${expectedDays}`);
      } else if (seen.has(day.dayIndex)) {
        issue(at('dayIndex'), 'День указан дважды');
      }
      seen.add(day.dayIndex);

      if (!day.isWorking) {
        if (day.startMinute !== null) issue(at('startMinute'), 'У выходного нет начала');
        if (day.durationMinutes !== null) issue(at('durationMinutes'), 'У выходного нет длительности');
        if (day.breakMinutes !== 0) issue(at('breakMinutes'), 'У выходного нет перерыва');
        return;
      }

      if (schedule.kind === 'flexible') {
        if (day.startMinute !== null) issue(at('startMinute'), 'У свободного графика нет времени начала');
        if (day.durationMinutes === null) issue(at('durationMinutes'), 'Укажите норму часов');
      } else {
        if (day.startMinute === null) issue(at('startMinute'), 'Укажите начало смены');
        if (day.durationMinutes === null) issue(at('durationMinutes'), 'Укажите длительность смены');
      }

      if (day.durationMinutes !== null && day.breakMinutes >= day.durationMinutes) {
        issue(at('breakMinutes'), 'Перерыв должен быть меньше длительности');
      }
    });
  })
  // Цикл только у `cycle`: у других видов поля обнуляются, а не отвергаются —
  // форма может сохранить их при смене вида, а CHECK БД пустил бы только null.
  .transform((schedule) => ({
    ...schedule,
    cycleLength: schedule.kind === 'cycle' ? (schedule.cycleLength ?? null) : null,
    cycleAnchor: schedule.kind === 'cycle' ? (schedule.cycleAnchor ?? null) : null,
    days: [...schedule.days].sort((a, b) => a.dayIndex - b.dayIndex),
  }));

export type SaveWorkScheduleDto = z.infer<typeof saveWorkScheduleSchema>;

/** График работы с днями — в списке и в карточке (дней не больше 28). */
export interface WorkScheduleItem extends WorkScheduleDefinition {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Где применяется график: подразделения и неудалённые сотрудники — в любой строке истории назначений. */
export interface WorkScheduleUsage {
  readonly departments: number;
  readonly personas: number;
}

/** Элемент списка `GET /work-schedules` (шаг 151): со счётчиками — для таблицы и подтверждения удаления. */
export interface WorkScheduleListItem extends WorkScheduleItem {
  readonly usage: WorkScheduleUsage;
}
