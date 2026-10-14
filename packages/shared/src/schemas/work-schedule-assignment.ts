import { z } from 'zod';
import type { ScheduleSource } from '../work-time/assignments';
import { dateOnlySchema, entityIdSchema } from './common';

/**
 * Назначение графика подразделению с даты (шаг 150, ADR-0031, п. 4). Дата не
 * раньше первого числа текущего месяца — проверяет сервис: «сегодня» знает он.
 */
export const saveDepartmentWorkScheduleSchema = z.object({
  validFrom: dateOnlySchema,
  workScheduleId: entityIdSchema,
});

export type SaveDepartmentWorkScheduleDto = z.infer<typeof saveDepartmentWorkScheduleSchema>;

/** То же сотруднику; `null` — «как у подразделения» с этой даты. */
export const savePersonaWorkScheduleSchema = z.object({
  validFrom: dateOnlySchema,
  workScheduleId: entityIdSchema.nullable(),
});

export type SavePersonaWorkScheduleDto = z.infer<typeof savePersonaWorkScheduleSchema>;

/** Строка истории назначений. У сотрудника `workScheduleId: null` — «как у подразделения». */
export interface WorkScheduleAssignmentRow {
  /** ГГГГ-ММ-ДД. */
  readonly validFrom: string;
  readonly workScheduleId: string | null;
  readonly workScheduleName: string | null;
}

/** Что действует сегодня и откуда: «по подразделению «Склад»». */
export interface EffectiveWorkSchedule {
  readonly workScheduleId: string | null;
  readonly name: string | null;
  readonly source: ScheduleSource;
  /** Только у `department`: подразделение, чья строка действует (своё или выше по дереву). */
  readonly departmentId?: string;
  readonly departmentName?: string;
}

/** Ответ `GET/PUT/DELETE /departments/:id/work-schedules` и `/personas/:id/work-schedules`. */
export interface WorkScheduleAssignments {
  /** Новые сверху. */
  readonly history: WorkScheduleAssignmentRow[];
  readonly effective: EffectiveWorkSchedule;
}
