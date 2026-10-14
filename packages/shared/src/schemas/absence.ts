import { z } from 'zod';
import { daysInclusive } from '../time/zoned';
import { ABSENCE_KINDS, ABSENCE_MAX_DAYS, ABSENCE_NOTE_MAX_LENGTH, type AbsenceKind } from '../work-time/absences';
import { booleanParam, dateOnlySchema, entityIdSchema, listParam } from './common';

/** Период «с — по» включительно: начало не позже конца, не длиннее года. Ошибка — на `pathTo`. */
function checkPeriod(from: string, to: string, pathTo: string, ctx: z.RefinementCtx): void {
  if (from > to) {
    ctx.addIssue({ code: 'custom', path: [pathTo], message: 'Конец раньше начала' });
  } else if (daysInclusive(from, to) > ABSENCE_MAX_DAYS) {
    ctx.addIssue({ code: 'custom', path: [pathTo], message: `Не длиннее ${ABSENCE_MAX_DAYS} дней` });
  }
}

/**
 * Создание и изменение отсутствия (шаг 149, ADR-0031, п. 5). Даты
 * включительно, любое прошлое допустимо: больничный приносят потом.
 * Сотрудника при изменении сменить нельзя — проверяет сервис.
 */
export const saveAbsenceSchema = z
  .object({
    personaId: entityIdSchema,
    kind: z.enum(ABSENCE_KINDS),
    dateFrom: dateOnlySchema,
    dateTo: dateOnlySchema,
    note: z
      .string()
      .trim()
      .max(ABSENCE_NOTE_MAX_LENGTH, `Не длиннее ${ABSENCE_NOTE_MAX_LENGTH} символов`)
      .nullish()
      .transform((value) => value || null),
  })
  .superRefine((absence, ctx) => checkPeriod(absence.dateFrom, absence.dateTo, 'dateTo', ctx));

export type SaveAbsenceDto = z.infer<typeof saveAbsenceSchema>;

/**
 * `GET /absences` — отсутствия, задевающие период (≤ 366 дней). Подразделения
 * — по умолчанию вместе с вложенными, как у отчётов.
 */
export const absenceListQuerySchema = z
  .object({
    from: dateOnlySchema,
    to: dateOnlySchema,
    personas: listParam(entityIdSchema),
    departments: listParam(entityIdSchema),
    includeNested: booleanParam.default(true),
  })
  .superRefine((query, ctx) => checkPeriod(query.from, query.to, 'to', ctx));

export type AbsenceListQueryDto = z.infer<typeof absenceListQuerySchema>;

/** Отсутствие с ФИО и подразделением сотрудника — в списке и в ответе на изменение. */
export interface AbsenceItem {
  readonly id: string;
  readonly personaId: string;
  readonly fio: string;
  /** Сотрудник мягко удалён: его отсутствия остаются историей. */
  readonly personaDeleted: boolean;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly kind: AbsenceKind;
  /** ГГГГ-ММ-ДД, включительно. */
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
