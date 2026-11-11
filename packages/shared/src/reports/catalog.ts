import type { Permission } from '../permissions/catalog';
import type { ReportPeriodKind } from './params';

/** Раздел каталога отчётов на экране. */
export type ReportGroup = 'presence' | 'workTime' | 'security';

/** Поле общей формы параметров (`reportQuerySchema`), которое отчёт показывает. */
export type ReportField = 'period' | 'departments' | 'personas' | 'territories' | 'devices' | 'threshold';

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
  /** Период, когда в запросе его нет (ссылка из каталога, `GET` без `period`): табелю — месяц (шаг 154). */
  readonly defaultPeriod: ReportPeriodKind;
  /**
   * Галочка «+ архивные события» (`archive=1`, ADR-0047, п. 17): у отчётов с
   * периодом в прошлом. У отчётов «на сейчас» — `false`, и `archive=1` — 400.
   */
  readonly archivable: boolean;
}

export const REPORT_CATALOG = {
  passages: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['period', 'departments', 'personas', 'territories', 'devices'],
    maxPeriodDays: 93,
    orientation: 'landscape',
    defaultPeriod: 'today',
    archivable: true,
  },
  // Без периода (шаг 145): «сейчас», `period` в результате — `null`.
  presence: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['departments', 'territories'],
    maxPeriodDays: 0,
    orientation: 'portrait',
    defaultPeriod: 'today',
    archivable: false,
  },
  evacuation: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['departments', 'territories'],
    maxPeriodDays: 0,
    orientation: 'portrait',
    defaultPeriod: 'today',
    archivable: false,
  },
  // Табель (шаг 154): месяц сеткой и по дням — один расчёт (computeAttendance).
  timesheet: {
    group: 'workTime',
    permission: 'reports.timesheet',
    fields: ['period', 'departments', 'personas'],
    maxPeriodDays: 31,
    orientation: 'landscape',
    defaultPeriod: 'thisMonth',
    archivable: true,
  },
  timesheetDays: {
    group: 'workTime',
    permission: 'reports.timesheet',
    fields: ['period', 'departments', 'personas'],
    maxPeriodDays: 62,
    orientation: 'portrait',
    defaultPeriod: 'thisMonth',
    archivable: true,
  },
  // Опоздания и ранние уходы (шаг 155): тот же расчёт, порог в минутах.
  lateness: {
    group: 'workTime',
    permission: 'reports.timesheet',
    fields: ['period', 'departments', 'personas', 'threshold'],
    maxPeriodDays: 93,
    orientation: 'portrait',
    defaultPeriod: 'thisMonth',
    archivable: true,
  },
  // «Не пришли сегодня» (шаг 155): оперативная картина, не табель — право просмотра; без периода — «сейчас».
  notArrived: {
    group: 'presence',
    permission: 'reports.view',
    fields: ['departments', 'personas'],
    maxPeriodDays: 0,
    orientation: 'portrait',
    defaultPeriod: 'today',
    archivable: false,
  },
  // Нарушения (шаг 156): отказы, тревоги дверей, работа в выходные, дни без выхода, дольше суток.
  violations: {
    group: 'security',
    permission: 'reports.view',
    fields: ['period', 'departments', 'devices'],
    maxPeriodDays: 31,
    orientation: 'portrait',
    defaultPeriod: 'lastWeek',
    archivable: true,
  },
  // Посещаемость подразделений (шаг 156): только числа, без времён прихода — не кадровые данные.
  departmentAttendance: {
    group: 'workTime',
    permission: 'reports.view',
    fields: ['period', 'departments'],
    maxPeriodDays: 31,
    orientation: 'landscape',
    defaultPeriod: 'thisMonth',
    archivable: true,
  },
} as const satisfies Record<string, ReportDefinitionMeta>;

export type ReportType = keyof typeof REPORT_CATALOG;

/** Строк отчёта на экране не больше (ADR-0029, п. 5); лишнее — `truncated` с советом сузить. */
export const REPORT_SCREEN_ROW_LIMIT = 10_000;

/** Строк отчёта в PDF не больше (шаг 142); сверх — `reports.tooLarge`, а не обрезанный документ. */
export const REPORT_PDF_MAX_ROWS = 20_000;
