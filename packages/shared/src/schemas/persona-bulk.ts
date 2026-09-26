import { z } from 'zod';
import { NO_POSITION } from '../personas/filter';
import { VALIDITY_STATUSES } from '../personas/validity';
import { entityIdSchema } from './common';
import { validityDateSchema } from './persona';
import type { PersonaFieldChange } from './persona-history';

/**
 * Массовые операции над сотрудниками (шаги 75–77): кого затронуть —
 * плоский список условий, что сделать — одна операция.
 */

export const BULK_MAX_PERSONAS = 5000;
export const BULK_MAX_CONDITIONS = 10;
export const BULK_PREVIEW_SAMPLE_SIZE = 20;

const conditionBase = {
  /** Связка с предыдущим условием. У первого — всегда 'and' и ни на что не влияет. */
  join: z.enum(['and', 'or']),
  /** «у кого НЕ …». */
  negate: z.boolean(),
};

/**
 * Одно условие — одно измерение PersonaFilter (шаг 63). Лимиты `ids` те же,
 * что у personaFilterSchema: схема фильтра не должна отклонить то, что
 * пропустила схема условия.
 */
export const bulkConditionSchema = z.discriminatedUnion('field', [
  z.object({ ...conditionBase, field: z.literal('accessGroup'), ids: z.array(entityIdSchema).min(1).max(128) }),
  z.object({
    ...conditionBase,
    field: z.literal('department'),
    ids: z.array(entityIdSchema).min(1).max(100),
    withDescendants: z.boolean(),
  }),
  z.object({
    ...conditionBase,
    field: z.literal('position'),
    ids: z.array(z.union([entityIdSchema, z.literal(NO_POSITION)])).min(1).max(100),
  }),
  z.object({ ...conditionBase, field: z.literal('validity'), statuses: z.array(z.enum(VALIDITY_STATUSES)).min(1).max(3) }),
]);
export type BulkCondition = z.infer<typeof bulkConditionSchema>;

export const bulkConditionsSchema = z
  .array(bulkConditionSchema)
  .min(1, 'Добавьте хотя бы одно условие')
  .max(BULK_MAX_CONDITIONS)
  .superRefine((conditions, ctx) => {
    // «ИЛИ» перед первым условием не с чем связывать — скорее всего, ошибка клиента.
    if (conditions[0] && conditions[0].join !== 'and') {
      ctx.addIssue({ code: 'custom', path: [0, 'join'], message: 'Первое условие не связывается с предыдущим' });
    }
  });

/** «И» связывает сильнее «ИЛИ»: [A, И B, ИЛИ C] → [[A, B], [C]]. Внешний массив — «ИЛИ», внутренний — «И». */
export function groupBulkConditions(conditions: readonly BulkCondition[]): BulkCondition[][] {
  const groups: BulkCondition[][] = [];
  for (const condition of conditions) {
    const current = groups[groups.length - 1];
    if (current && condition.join === 'and') current.push(condition);
    else groups.push([condition]);
  }
  return groups;
}

/** Что сделать с датой срока: не трогать / установить / снять ограничение. */
const dateChangeSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('keep') }),
  z.object({ mode: z.literal('set'), date: validityDateSchema }),
  z.object({ mode: z.literal('clear') }),
]);

const updateOperations = [
  z.object({ kind: z.literal('accessGroup'), accessGroupId: entityIdSchema }),
  z.object({ kind: z.literal('department'), departmentId: entityIdSchema }),
  /** null — снять должность. */
  z.object({ kind: z.literal('position'), positionId: entityIdSchema.nullable() }),
  z.object({ kind: z.literal('validity'), validFrom: dateChangeSchema, validUntil: dateChangeSchema }),
] as const;

/**
 * Проверки операции над сроком, которые не зависят от сотрудника.
 * Если одна дата `keep`, а другая меняется, итог у каждого свой —
 * его проверяет план (конфликты), а не схема.
 */
function checkValidity(operation: { kind: string }, ctx: z.RefinementCtx): void {
  if (operation.kind !== 'validity') return;
  const { validFrom, validUntil } = operation as z.infer<(typeof updateOperations)[3]>;

  if (validFrom.mode === 'keep' && validUntil.mode === 'keep') {
    // Без пути: претензия к операции целиком, а не к одной из дат.
    ctx.addIssue({ code: 'custom', message: 'Выберите, что изменить в сроке доступа' });
  }
  if (validFrom.mode === 'set' && validUntil.mode === 'set' && validFrom.date > validUntil.date) {
    ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'Окончание срока раньше начала' });
  }
}

export const bulkUpdateOperationSchema = z.discriminatedUnion('kind', [...updateOperations]).superRefine(checkValidity);
export const bulkOperationSchema = z
  .discriminatedUnion('kind', [...updateOperations, z.object({ kind: z.literal('delete') })])
  .superRefine(checkValidity);

export const bulkPreviewRequestSchema = z.object({
  conditions: bulkConditionsSchema,
  operation: bulkOperationSchema,
});

export type BulkUpdateOperation = z.infer<typeof bulkUpdateOperationSchema>;
export type BulkOperation = z.infer<typeof bulkOperationSchema>;
export type BulkPreviewDto = z.infer<typeof bulkPreviewRequestSchema>;

export interface BulkPreviewItem {
  id: string;
  fio: string;
  /** Текущее подразделение — путь. */
  department: string;
  /** Что изменится; у удаления — пусто. */
  changes: PersonaFieldChange[];
}

export interface BulkConflictItem {
  id: string;
  fio: string;
  /** Срок после операции — начало позже окончания. */
  validFrom: string;
  validUntil: string;
}

export interface BulkPreview {
  /** Дата, на которую считались условия по сроку. Вернуть в применение (шаг 76). */
  today: string;
  /** Отпечаток затрагиваемых. Вернуть в применение: не совпадёт — 409. */
  fingerprint: string;
  matchedCount: number;
  affectedCount: number;
  /** Подошли под условия, но уже с целевым значением — операция их не тронет. */
  unchangedCount: number;
  conflictCount: number;
  /** Первые BULK_PREVIEW_SAMPLE_SIZE затрагиваемых — по ФИО. */
  sample: BulkPreviewItem[];
  conflictSample: BulkConflictItem[];
  /** Только для удаления: сколько пропусков будет отозвано. */
  revoked: { cards: number; plates: number; pins: number } | null;
}

/** Что пришло из предпросмотра и должно совпасть при применении (шаг 76). */
const previewEcho = {
  today: z.iso.date(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
};

export const bulkUpdateRequestSchema = z.object({
  conditions: bulkConditionsSchema,
  operation: bulkUpdateOperationSchema,
  ...previewEcho,
});
export const bulkDeleteRequestSchema = z.object({ conditions: bulkConditionsSchema, ...previewEcho });

export type BulkUpdateDto = z.infer<typeof bulkUpdateRequestSchema>;
export type BulkDeleteDto = z.infer<typeof bulkDeleteRequestSchema>;

export interface BulkApplyResult {
  affectedCount: number;
}

/**
 * Что делает операция — в словах для журнала и подтверждения
 * (UI_MESSAGES.personaBulk.operationSummary). Имена, а не id: сервер берёт
 * их из подписей плана, клиент — из справочника формы.
 */
export type BulkOperationSummary =
  | { kind: 'accessGroup'; name: string }
  | { kind: 'department'; path: string }
  | { kind: 'position'; name: string | null }
  | { kind: 'validity' };
