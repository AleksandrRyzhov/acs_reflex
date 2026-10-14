import type { Permission } from '../permissions/catalog';

/** Раздел каталога отчётов на экране. */
export type ReportGroup = 'presence' | 'workTime' | 'security';

/** Поле общей формы параметров (`reportQuerySchema`), которое отчёт показывает. */
export type ReportField = 'period' | 'departments' | 'personas' | 'territories' | 'devices';

/**
 * Что сервер и клиент знают об отчёте (ADR-0029, п. 1). Названия и описания —
 * не здесь, а в `REPORT_MESSAGES`: каталог — данные, тексты — словарь.
 */
export interface ReportDefinitionMeta {
  readonly group: ReportGroup;
  readonly permission: Permission;
  readonly fields: readonly ReportField[];
  /** Длиннее — `reports.periodTooLong` (ADR-0029, п. 5: подробные — 93, сводные — 366). */
  readonly maxPeriodDays: number;
  readonly orientation: 'portrait' | 'landscape';
}

export const REPORT_CATALOG = {
  passages: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['period', 'departments', 'personas', 'territories', 'devices'],
    maxPeriodDays: 93,
    orientation: 'landscape',
  },
  // Без периода (шаг 145): «сейчас», `period` в результате — `null`.
  presence: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['departments', 'territories'],
    maxPeriodDays: 0,
    orientation: 'portrait',
  },
  evacuation: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['departments', 'territories'],
    maxPeriodDays: 0,
    orientation: 'portrait',
  },
} as const satisfies Record<string, ReportDefinitionMeta>;

export type ReportType = keyof typeof REPORT_CATALOG;

/** Строк отчёта на экране не больше (ADR-0029, п. 5); лишнее — `truncated` с советом сузить. */
export const REPORT_SCREEN_ROW_LIMIT = 10_000;

/** Строк отчёта в PDF не больше (шаг 142); сверх — `reports.tooLarge`, а не обрезанный документ. */
export const REPORT_PDF_MAX_ROWS = 20_000;
