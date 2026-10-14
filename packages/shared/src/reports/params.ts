import { z } from 'zod';
import { booleanParam, dateOnlySchema, entityIdSchema, listParam, territoryIdParam } from '../schemas/common';

export const REPORT_PERIOD_KINDS = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'custom'] as const;
export type ReportPeriodKind = (typeof REPORT_PERIOD_KINDS)[number];

/** Не больше стольких id в одном списке области (ADR-0029, п. 2). */
export const REPORT_MAX_SCOPE_IDS = 100;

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
