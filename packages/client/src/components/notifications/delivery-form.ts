import {
  saveReportDeliverySchema,
  UI_MESSAGES,
  type ReportDeliveryFormat,
  type ReportDeliveryFrequency,
  type ReportDeliveryItem,
  type SaveReportDeliveryInput,
} from '@reflex/shared';
import { zodFormValidator } from '../../lib/forms';

const T = UI_MESSAGES.notifications.deliveries;

/** Дни недели — строками (значения `Chip`): '1' — понедельник … '7' — воскресенье. */
export const ALL_WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;
export const WORKING_WEEKDAYS = ['1', '2', '3', '4', '5'] as const;

/**
 * Значения шторки рассылки (шаг 167). День месяца — `number | string`
 * (пустое поле `NumberInput`), сохранённый отчёт — `null`, пока не выбран.
 */
export interface DeliveryFormValues {
  name: string;
  enabled: boolean;
  presetId: string | null;
  frequency: ReportDeliveryFrequency;
  weekdays: string[];
  dayOfMonth: number | string;
  time: string;
  format: ReportDeliveryFormat;
  recipientIds: string[];
}

/**
 * Начальные значения. Чужая рассылка (`foreign`) начинается без отчёта: сервер
 * принимает только свой сохранённый отчёт (шаг 166), и выбрать его — осознанно.
 */
export function initialDeliveryValues(delivery: ReportDeliveryItem | null, foreign: boolean): DeliveryFormValues {
  if (!delivery) {
    return {
      name: '',
      enabled: true,
      presetId: null,
      frequency: 'daily',
      weekdays: [...WORKING_WEEKDAYS],
      dayOfMonth: 1,
      time: '09:30',
      format: 'both',
      recipientIds: [],
    };
  }
  return {
    name: delivery.name,
    enabled: delivery.enabled,
    presetId: foreign ? null : delivery.preset.id,
    frequency: delivery.frequency,
    weekdays: delivery.frequency === 'daily' ? delivery.weekdays.map(String) : [...WORKING_WEEKDAYS],
    dayOfMonth: delivery.dayOfMonth ?? 1,
    time: delivery.time,
    format: delivery.format,
    recipientIds: delivery.recipients.map((recipient) => recipient.id),
  };
}

/** Значения → тело запроса; поля другой частоты отбрасывает схема. */
export function toDeliveryDto(values: DeliveryFormValues): SaveReportDeliveryInput {
  return {
    name: values.name,
    enabled: values.enabled,
    presetId: values.presetId ?? '',
    frequency: values.frequency,
    weekdays: values.weekdays.map(Number),
    // Пустое поле у ежемесячной — ошибка схемы на поле; у ежедневной день не нужен.
    dayOfMonth:
      values.frequency !== 'monthly' ? null : typeof values.dayOfMonth === 'number' ? values.dayOfMonth : Number.NaN,
    time: values.time,
    format: values.format,
    recipientIds: values.recipientIds,
  };
}

const schemaErrors = zodFormValidator(saveReportDeliverySchema);

/**
 * Проверка — та же схема, что у сервера. «Выберите отчёт» вместо «Некорректный
 * идентификатор»; дни и день месяца проверяются и здесь: проверки схемы поверх
 * объекта не запускаются, пока в нём есть другие ошибки.
 */
export function validateDeliveryForm(values: DeliveryFormValues): Record<string, string> {
  const errors = schemaErrors(toDeliveryDto(values) as never);
  if (values.presetId === null) errors.presetId = T.presetRequired;
  if (values.frequency === 'daily' && values.weekdays.length === 0) {
    errors.weekdays ??= T.weekdaysRequired;
  }
  return errors;
}
