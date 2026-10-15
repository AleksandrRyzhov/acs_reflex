import { z } from 'zod';
import { REPORT_DELIVERY_FREQUENCIES, type ReportDeliveryFrequency } from '../notifications/delivery-schedule';
import type { ReportType } from '../reports/catalog';
import { formatTimeOfDay, MINUTES_PER_DAY, parseTimeOfDay } from '../schedules/intervals';
import { entityIdSchema } from './common';
import type { NotificationChannel, NotificationRecipientStatus } from './notification-recipient';

/** Что прислать: PDF-документ, сводку текстом или оба (подпись к документу). */
export const REPORT_DELIVERY_FORMATS = ['pdf', 'summary', 'both'] as const;
export type ReportDeliveryFormat = (typeof REPORT_DELIVERY_FORMATS)[number];

/** Итог последнего планового запуска (`report_deliveries.last_run_status`). */
export const REPORT_DELIVERY_RUN_STATUSES = ['ok', 'failed', 'skipped'] as const;
export type ReportDeliveryRunStatus = (typeof REPORT_DELIVERY_RUN_STATUSES)[number];

/** Не больше стольких получателей у рассылки — как у правила. */
export const REPORT_DELIVERY_MAX_RECIPIENTS = 100;
/** День месяца: 29–31 бывают не в каждом месяце. */
export const REPORT_DELIVERY_MAX_DAY_OF_MONTH = 28;

/**
 * Отчёт по расписанию (шаг 166, ADR-0032, п. 5): сохранённый отчёт (только
 * свой — проверяет сервер), частота, время `ЧЧ:ММ` (→ минуты суток), что
 * прислать и кому. У ежедневной — дни недели (1 — понедельник … 7 —
 * воскресенье), у ежемесячной — день 1..28; поле другой частоты отбрасывается.
 */
export const saveReportDeliverySchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите название').max(100, 'Не длиннее 100 символов'),
    enabled: z.boolean().default(true),
    presetId: entityIdSchema,
    frequency: z.enum(REPORT_DELIVERY_FREQUENCIES, 'Неизвестная частота'),
    weekdays: z
      .array(z.number().int('Ожидается день недели').min(1, 'Ожидается день недели').max(7, 'Ожидается день недели'))
      .max(7, 'Не больше 7 дней')
      .default([])
      .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
    dayOfMonth: z
      .number('Ожидается число')
      .int('Ожидается целое число')
      .min(1, 'Не меньше 1')
      .max(REPORT_DELIVERY_MAX_DAY_OF_MONTH, `Не больше ${REPORT_DELIVERY_MAX_DAY_OF_MONTH}`)
      .nullish(),
    time: z.string('Укажите время').refine((value) => {
      const minute = parseTimeOfDay(value);
      return minute !== null && minute < MINUTES_PER_DAY;
    }, 'Время — ЧЧ:ММ, от 00:00 до 23:59'),
    format: z.enum(REPORT_DELIVERY_FORMATS, 'Неизвестный формат').default('both'),
    recipientIds: z
      .array(entityIdSchema)
      .min(1, 'Выберите хотя бы одного получателя')
      .max(REPORT_DELIVERY_MAX_RECIPIENTS, `Не больше ${REPORT_DELIVERY_MAX_RECIPIENTS} значений`)
      .transform((ids) => [...new Set(ids)]),
  })
  .superRefine((dto, ctx) => {
    if (dto.frequency === 'daily' && dto.weekdays.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Выберите хотя бы один день недели' });
    }
    if (dto.frequency === 'monthly' && (dto.dayOfMonth === null || dto.dayOfMonth === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['dayOfMonth'], message: 'Укажите день месяца' });
    }
  })
  .transform(({ time, ...dto }) => ({
    ...dto,
    weekdays: dto.frequency === 'daily' ? dto.weekdays : [],
    dayOfMonth: dto.frequency === 'monthly' ? (dto.dayOfMonth ?? null) : null,
    timeMinute: parseTimeOfDay(time)!,
  }));

export type SaveReportDeliveryInput = z.input<typeof saveReportDeliverySchema>;
export type SaveReportDeliveryDto = z.output<typeof saveReportDeliverySchema>;

/** `PUT /report-deliveries/:id/enabled`. */
export const setReportDeliveryEnabledSchema = z.object({ enabled: z.boolean('Ожидается да или нет') });
export type SetReportDeliveryEnabledDto = z.infer<typeof setReportDeliveryEnabledSchema>;

/** Минута суток → `ЧЧ:ММ` для ответа API и формы. */
export function reportDeliveryTime(timeMinute: number): string {
  return formatTimeOfDay(timeMinute);
}

/** Рассылка в ответе API. */
export interface ReportDeliveryItem {
  id: string;
  name: string;
  enabled: boolean;
  /** Сохранённый отчёт и его тип. */
  preset: { id: string; name: string; reportType: ReportType };
  /** Владелец — владелец набора: отчёт строится с его правами. */
  owner: { id: string; name: string };
  frequency: ReportDeliveryFrequency;
  /** 1 — понедельник … 7 — воскресенье; у ежемесячной пусто. */
  weekdays: number[];
  dayOfMonth: number | null;
  /** `ЧЧ:ММ`. */
  time: string;
  format: ReportDeliveryFormat;
  recipients: { id: string; name: string; channel: NotificationChannel; status: NotificationRecipientStatus }[];
  /** ISO; `null` — рассылка выключена. */
  nextRunAt: string | null;
  /** Последний плановый запуск («Отправить сейчас» его не меняет); `null` — ещё не было. */
  lastRun: {
    /** ISO планового момента. */
    at: string;
    status: ReportDeliveryRunStatus;
    errorCode: string | null;
    /** Причина словами — из `ERROR_CATALOG`. */
    errorMessage: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
}
