import { z } from 'zod';
import { dateOnlySchema, directoryNameSchema, entityIdSchema } from '../schemas/common';
import { REPORT_CATALOG, type ReportType } from './catalog';
import {
  REPORT_MAX_SCOPE_IDS,
  REPORT_MAX_THRESHOLD_MINUTES,
  REPORT_PERIOD_KINDS,
  type ReportPeriodKind,
  type ReportQueryDto,
} from './params';

/**
 * Группировка сводных отчётов (колонка `report_presets.group_by`, CHECK в
 * миграции шага 147). Заведена заранее — меньше миграций; пока не используется.
 */
export const REPORT_GROUP_BY_KINDS = ['department', 'territory', 'device', 'day'] as const;
export type ReportGroupBy = (typeof REPORT_GROUP_BY_KINDS)[number];

const REPORT_TYPES = Object.keys(REPORT_CATALOG) as [ReportType, ...ReportType[]];

/** Список области: повторы схлопываются — пара «набор — сущность» в таблице одна. */
function idList<T extends string | number>(item: z.ZodType<T>) {
  return z
    .array(item)
    .max(REPORT_MAX_SCOPE_IDS, `Не больше ${REPORT_MAX_SCOPE_IDS} значений`)
    .default([])
    .transform((ids) => [...new Set(ids)]);
}

/**
 * Сохранённый отчёт (шаг 147): имя, тип и поля `reportQuerySchema` — но телом
 * JSON, списки — массивами. Даты хранятся только у своего периода (CHECK в
 * БД): у остальных отбрасываются.
 */
export const saveReportPresetSchema = z
  .object({
    name: directoryNameSchema,
    reportType: z.enum(REPORT_TYPES, 'Неизвестный отчёт'),
    period: z.enum(REPORT_PERIOD_KINDS, 'Неизвестный период').default('today'),
    from: dateOnlySchema.nullish(),
    to: dateOnlySchema.nullish(),
    departments: idList(entityIdSchema),
    includeNested: z.boolean().default(true),
    personas: idList(entityIdSchema),
    territories: idList(z.number().int().positive('Некорректный идентификатор')),
    devices: idList(entityIdSchema),
    // Порог отчёта (шаг 155), минуты; у отчёта без поля `threshold` отбрасывается.
    threshold: z
      .number('Ожидается число минут')
      .int('Ожидается целое число минут')
      .min(0, 'Не меньше 0')
      .max(REPORT_MAX_THRESHOLD_MINUTES, `Не больше ${REPORT_MAX_THRESHOLD_MINUTES}`)
      .default(0),
    // «+ архивные события» (шаг 236); у отчёта без `archivable` отбрасывается.
    includeArchive: z.boolean().default(false),
  })
  .superRefine((dto, ctx) => {
    if (dto.period !== 'custom') return;
    if (!dto.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Укажите начало периода' });
    if (!dto.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Укажите конец периода' });
    if (dto.from && dto.to && dto.from > dto.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Конец периода раньше начала' });
    }
  })
  .transform((dto) => {
    const custom = dto.period === 'custom';
    const fields: readonly string[] = REPORT_CATALOG[dto.reportType].fields;
    return {
      ...dto,
      from: custom ? (dto.from ?? null) : null,
      to: custom ? (dto.to ?? null) : null,
      threshold: fields.includes('threshold') ? dto.threshold : 0,
      includeArchive: REPORT_CATALOG[dto.reportType].archivable && dto.includeArchive,
    };
  });

export type SaveReportPresetInput = z.input<typeof saveReportPresetSchema>;
export type SaveReportPresetDto = z.output<typeof saveReportPresetSchema>;

/** Сущность области с текущим именем — для подписи «Склад, Охрана + 2». */
export interface ReportPresetScopeItem<Id extends string | number = string> {
  id: Id;
  name: string;
}

/** Сохранённый отчёт в ответе API: параметры и область с именами. */
export interface ReportPreset {
  id: string;
  name: string;
  reportType: ReportType;
  period: ReportPeriodKind;
  /** `ГГГГ-ММ-ДД`; только у `custom`. */
  from: string | null;
  to: string | null;
  includeNested: boolean;
  departments: ReportPresetScopeItem[];
  /** Мягко удалённый сотрудник остаётся в наборе — с пометкой. */
  personas: (ReportPresetScopeItem & { deleted: boolean })[];
  /** Скрытая зона остаётся в наборе. */
  territories: (ReportPresetScopeItem<number> & { hidden: boolean })[];
  devices: ReportPresetScopeItem[];
  /** Порог в минутах (шаг 155); 0 — без порога. */
  threshold: number;
  /** Строить вместе с архивом журнала (`archive=1`, ADR-0047, п. 17); рассылка — тоже. */
  includeArchive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Параметры набора — то, что нужно для перевода в запрос отчёта. */
export type ReportPresetParams = Pick<
  ReportPreset,
  | 'period'
  | 'from'
  | 'to'
  | 'includeNested'
  | 'departments'
  | 'personas'
  | 'territories'
  | 'devices'
  | 'threshold'
  | 'includeArchive'
>;

/**
 * Набор → параметры отчёта (`ReportQueryDto`). Общая для экрана и рассылки
 * этапа 5. Пустой список области — «без ограничения» (`undefined`), а не
 * «ничего» (`[]`): так же, как пустое поле формы.
 */
export function presetToReportQuery(preset: ReportPresetParams): ReportQueryDto {
  const ids = <Id>(items: readonly { id: Id }[]) => (items.length > 0 ? items.map((item) => item.id) : undefined);
  return {
    period: preset.period,
    from: preset.period === 'custom' ? (preset.from ?? undefined) : undefined,
    to: preset.period === 'custom' ? (preset.to ?? undefined) : undefined,
    departments: ids(preset.departments),
    includeNested: preset.includeNested,
    personas: ids(preset.personas),
    territories: ids(preset.territories),
    devices: ids(preset.devices),
    threshold: preset.threshold,
    archive: preset.includeArchive,
  };
}
