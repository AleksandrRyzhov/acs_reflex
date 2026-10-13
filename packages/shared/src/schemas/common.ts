import { z } from 'zod';

/** Идентификатор записи в пути запроса. Невалидный UUID — 400, а не 500 от Postgres. */
export const entityIdSchema = z.uuid('Некорректный идентификатор');

/** Название записи справочника. */
export const directoryNameSchema = z
  .string()
  .trim()
  .min(1, 'Укажите название')
  .max(100, 'Не длиннее 100 символов');

/** Дата без времени 'ГГГГ-ММ-ДД' — период отчёта (шаг 141). Срок доступа — свой `validityDateSchema` с диапазоном терминалов. */
export const dateOnlySchema = z.iso.date('Дата в формате ГГГГ-ММ-ДД');

/** Не больше стольких значений в одном фильтре-списке: строка запроса не резиновая. */
const MAX_LIST_PARAM_VALUES = 200;

/**
 * Список через запятую в query-строке: `?devices=a,b`. Пустая строка —
 * фильтра нет (`undefined`). Общий для журнала и отчётов (шаг 141).
 */
export function listParam<T extends z.ZodType<unknown, string>>(item: T, max = MAX_LIST_PARAM_VALUES) {
  return z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : undefined))
    .pipe(z.array(item).max(max, `Не больше ${max} значений`).optional());
}

/** Флаг в query-строке: '1' / '0'. */
export const booleanParam = z.enum(['1', '0'], 'Ожидается 1 или 0').transform((value) => value === '1');

/** Номер зоны в query-строке (ADR-0025, п. 2 — `INT`, не UUID). */
export const territoryIdParam = z
  .string()
  .regex(/^\d{1,9}$/, 'Некорректный идентификатор')
  .transform(Number);
