import { z } from 'zod';
import { booleanParam, dateOnlySchema, entityIdSchema, listParam, territoryIdParam } from '../schemas/common';

export const REPORT_PERIOD_KINDS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'custom'] as const;
export type ReportPeriodKind = (typeof REPORT_PERIOD_KINDS)[number];

/** Не больше стольких id в одном списке области (ADR-0029, п. 2). */
export const REPORT_MAX_SCOPE_IDS = 100;

/** Порог «Не показывать меньше, мин» (шаг 155): опоздания и ранние уходы короче — не в отчёте. */
export const REPORT_MAX_THRESHOLD_MINUTES = 600;

/**
 * `archive=1` у отчёта «на сейчас» (`REPORT_CATALOG[тип].archivable = false`) —
 * `fieldErrors.archive`. Схема одна на все отчёты и тип не знает, поэтому
 * проверяет каркас отчётов, а сообщение — здесь, рядом с остальными.
 */
export const REPORT_ARCHIVE_UNSUPPORTED = 'У этого отчёта нет архивных событий';

/**
 * Общая форма параметров отчёта — query-строка `GET /reports/<отчёт>`
 * (ADR-0029, п. 2). Списки — через запятую, как у журнала; `includeNested` —
 * `1` или `0`. Какие поля показывать в форме, говорит `REPORT_CATALOG[тип].fields`.
 */
export const reportQuerySchema = z
  .object({
    // Без периода — умолчание отчёта (`REPORT_CATALOG[тип].defaultPeriod`, шаг 154): его знает каркас.
    period: z.enum(REPORT_PERIOD_KINDS, 'Неизвестный период').optional(),
    from: dateOnlySchema.optional(),
    to: dateOnlySchema.optional(),
    departments: listParam(entityIdSchema, REPORT_MAX_SCOPE_IDS),
    includeNested: booleanParam.default(true),
    personas: listParam(entityIdSchema, REPORT_MAX_SCOPE_IDS),
    territories: listParam(territoryIdParam, REPORT_MAX_SCOPE_IDS),
    devices: listParam(entityIdSchema, REPORT_MAX_SCOPE_IDS),
    // Минуты; поле формы — только у отчётов с `threshold` в `fields` (шаг 155).
    threshold: z.coerce
      .number('Ожидается число минут')
      .int('Ожидается целое число минут')
      .min(0, 'Не меньше 0')
      .max(REPORT_MAX_THRESHOLD_MINUTES, `Не больше ${REPORT_MAX_THRESHOLD_MINUTES}`)
      .default(0),
    // «+ архивные события» (ADR-0047, п. 17): только у отчётов с `archivable` — проверяет каркас.
    archive: booleanParam.default(false),
  })
  .superRefine((query, ctx) => {
    if (query.period !== 'custom') return;
    if (!query.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Укажите начало периода' });
    if (!query.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Укажите конец периода' });
    if (query.from && query.to && query.from > query.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Конец периода раньше начала' });
    }
  });

export type ReportQueryDto = z.infer<typeof reportQuerySchema>;
