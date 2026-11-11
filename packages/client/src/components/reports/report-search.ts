import {
  REPORT_CATALOG,
  REPORT_MAX_SCOPE_IDS,
  REPORT_MAX_THRESHOLD_MINUTES,
  REPORT_PERIOD_KINDS,
  dateOnlySchema,
  entityIdSchema,
  resolveReportPeriod,
  type ReportPeriodKind,
  type ReportPreset,
  type ReportPresetParams,
  type ReportType,
  type SaveReportPresetInput,
} from '@reflex/shared';
import { z } from 'zod';
import type { ReportQueryParams } from '../../api/reports';

/** Номер зоны (ADR-0025, п. 2), а не UUID. */
const TERRITORY_ID = /^\d{1,9}$/;

/** Одно число роутер разбирает как JSON (`?territories=3`) — возвращаем строкой. */
const stringParam = z
  .preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string().optional())
  .catch(undefined);

/**
 * Параметры отчёта в URL — по форме `reportQuerySchema` (те же имена и
 * значения: строка уходит в запрос как есть), но без ошибок: испорченное
 * поле отбрасывается к умолчанию, а не ломает экран. Умолчания в URL не
 * пишутся: период отчёта по умолчанию (`defaultPeriod` каталога: «сегодня»,
 * у табеля — «этот месяц») — без `period`, «включая вложенные» — без `includeNested`.
 */
const rawSearchSchema = z.object({
  period: z.enum(REPORT_PERIOD_KINDS).optional().catch(undefined),
  from: dateOnlySchema.optional().catch(undefined),
  to: dateOnlySchema.optional().catch(undefined),
  departments: stringParam,
  includeNested: z.literal(0).optional().catch(undefined),
  personas: stringParam,
  territories: stringParam,
  devices: stringParam,
  threshold: z.coerce.number().int().min(1).max(REPORT_MAX_THRESHOLD_MINUTES).optional().catch(undefined),
  // «+ архивные события» (шаг 239): только `archive=1`, выключено — параметра нет.
  archive: z.literal(1).optional().catch(undefined),
  // Открыт из сохранённого отчёта (шаг 147): id набора, параметры — рядом, как обычно.
  preset: entityIdSchema.optional().catch(undefined),
});

export interface ReportSearch {
  /** Нет — период отчёта по умолчанию (`REPORT_CATALOG[тип].defaultPeriod`); его подставляет и сервер. */
  period?: ReportPeriodKind;
  from?: string;
  to?: string;
  departments?: string;
  includeNested?: 0;
  personas?: string;
  territories?: string;
  devices?: string;
  /** Порог, минуты (шаг 155); 0 — без порога, в URL не пишется. */
  threshold?: number;
  /** «+ архивные события» (ADR-0047, п. 17); выключено — в URL не пишется. */
  archive?: 1;
  /** Сохранённый отчёт, из которого открыт экран; в запрос отчёта не уходит. */
  preset?: string;
}

export function parseReportSearch(search: Record<string, unknown>): ReportSearch {
  const raw = rawSearchSchema.parse(search);
  const custom = raw.period === 'custom' && raw.from && raw.to && raw.from <= raw.to;
  // Свой период без дат или с перепутанными — к умолчанию отчёта.
  const period = raw.period === 'custom' && !custom ? undefined : raw.period;
  return {
    period,
    from: custom ? raw.from : undefined,
    to: custom ? raw.to : undefined,
    departments: joinIds(splitIds(raw.departments, isEntityId)),
    includeNested: raw.includeNested,
    personas: joinIds(splitIds(raw.personas, isEntityId)),
    territories: joinIds(splitIds(raw.territories, (id) => TERRITORY_ID.test(id))),
    devices: joinIds(splitIds(raw.devices, isEntityId)),
    threshold: raw.threshold,
    archive: raw.archive,
    preset: raw.preset,
  };
}

function isEntityId(id: string): boolean {
  return entityIdSchema.safeParse(id).success;
}

/** Значения списка; чужие отбрасываются, сверх предела сервера — тоже. */
function splitIds(value: string | undefined, valid: (id: string) => boolean): string[] {
  return value ? value.split(',').filter(valid).slice(0, REPORT_MAX_SCOPE_IDS) : [];
}

/** Список обратно в URL; пустой — параметра нет. */
function joinIds(ids: readonly string[]): string | undefined {
  return ids.length > 0 ? ids.join(',') : undefined;
}

/** Строка запроса `GET /reports/<тип>` и `POST …/pdf`. */
export function reportQueryParams(search: ReportSearch): ReportQueryParams {
  return {
    period: search.period,
    from: search.from,
    to: search.to,
    departments: search.departments,
    includeNested: search.includeNested === 0 ? '0' : undefined,
    personas: search.personas,
    territories: search.territories,
    devices: search.devices,
    threshold: search.threshold ? String(search.threshold) : undefined,
    archive: search.archive === 1 ? '1' : undefined,
  };
}

/** Черновик формы параметров: правки копятся, в URL уходят по «Сформировать». */
export interface ReportDraft {
  period: ReportPeriodKind;
  from: string | null;
  to: string | null;
  departments: string[];
  includeNested: boolean;
  personas: string[];
  territories: string[];
  devices: string[];
  /** Минуты; 0 — без порога. */
  threshold: number;
  /** «+ архивные события». */
  archive: boolean;
}

export function draftFromSearch(search: ReportSearch, defaultPeriod: ReportPeriodKind): ReportDraft {
  return {
    period: search.period ?? defaultPeriod,
    from: search.from ?? null,
    to: search.to ?? null,
    departments: splitIds(search.departments, isEntityId),
    includeNested: search.includeNested !== 0,
    personas: splitIds(search.personas, isEntityId),
    territories: splitIds(search.territories, (id) => TERRITORY_ID.test(id)),
    devices: splitIds(search.devices, isEntityId),
    threshold: search.threshold ?? 0,
    archive: search.archive === 1,
  };
}

/** Черновик → URL. Свой период без обеих дат сюда не попадает: его не пускает форма. */
export function searchFromDraft(draft: ReportDraft, defaultPeriod: ReportPeriodKind): ReportSearch {
  const custom = draft.period === 'custom';
  return {
    period: draft.period === defaultPeriod ? undefined : draft.period,
    from: custom ? (draft.from ?? undefined) : undefined,
    to: custom ? (draft.to ?? undefined) : undefined,
    departments: joinIds(draft.departments),
    // «Включая вложенные» без подразделений ничего не значит — в URL не пишем.
    includeNested: draft.departments.length > 0 && !draft.includeNested ? 0 : undefined,
    personas: joinIds(draft.personas),
    territories: joinIds(draft.territories),
    devices: joinIds(draft.devices),
    threshold: draft.threshold > 0 ? draft.threshold : undefined,
    archive: draft.archive ? 1 : undefined,
  };
}

/**
 * Начало периода черновика — момент, с которого отчёт читает журнал: по нему
 * решается, задевает ли период архив (`ArchiveToggle`). Пояс — экрана: сервер
 * свой пояс экранам отчётов не отдаёт, а пульт стоит на том же объекте. Свой
 * период без дат — неизвестно.
 */
export function draftPeriodStart(draft: Pick<ReportDraft, 'period' | 'from' | 'to'>, now: Date = new Date()): Date | undefined {
  if (draft.period === 'custom' && (!draft.from || !draft.to)) return undefined;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return resolveReportPeriod({ period: draft.period, from: draft.from ?? undefined, to: draft.to ?? undefined }, now, timeZone).fromInstant;
}

/** Сколько условий задано — число на кнопке «Параметры» узкого экрана: период не по умолчанию и непустые списки. */
export function reportParamCount(search: ReportSearch): number {
  const { period, departments, personas, territories, devices, threshold, archive } = search;
  return [period, departments, personas, territories, devices, threshold, archive].filter(Boolean).length;
}

/** Одинаковы ли параметры: повторное «Сформировать» с теми же — перезапрос, а не переход. */
export function sameReportSearch(a: ReportSearch, b: ReportSearch): boolean {
  const left = reportQueryParams(a);
  const right = reportQueryParams(b);
  return (Object.keys(left) as (keyof ReportQueryParams)[]).every((key) => left[key] === right[key]);
}

/** Сохранённый отчёт → параметры в URL (без `preset`: его добавляет вызывающий). */
export function searchFromPreset(preset: ReportPresetParams & Pick<ReportPreset, 'reportType'>): ReportSearch {
  return searchFromDraft(
    {
      period: preset.period,
      from: preset.from,
      to: preset.to,
      departments: preset.departments.map((item) => item.id),
      includeNested: preset.includeNested,
      personas: preset.personas.map((item) => item.id),
      territories: preset.territories.map((item) => String(item.id)),
      devices: preset.devices.map((item) => item.id),
      threshold: preset.threshold,
      archive: preset.includeArchive,
    },
    REPORT_CATALOG[preset.reportType].defaultPeriod,
  );
}

/** Параметры из URL → тело сохранения набора (`POST`/`PUT /report-presets`). */
export function presetInputFromSearch(search: ReportSearch, reportType: ReportType, name: string): SaveReportPresetInput {
  const draft = draftFromSearch(search, REPORT_CATALOG[reportType].defaultPeriod);
  return {
    name,
    reportType,
    period: draft.period,
    from: draft.from,
    to: draft.to,
    departments: draft.departments,
    includeNested: draft.includeNested,
    personas: draft.personas,
    territories: draft.territories.map(Number),
    devices: draft.devices,
    threshold: draft.threshold,
    includeArchive: draft.archive,
  };
}
