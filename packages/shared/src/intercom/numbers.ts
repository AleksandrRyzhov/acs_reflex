import { z } from 'zod';
import { entityIdSchema } from '../schemas/common';

/** Адресатов у номера. Лимит держит колонка `slot` в БД, здесь — та же граница для API. */
export const INTERCOM_NUMBER_RECIPIENT_LIMIT = 16;

/**
 * Номер комнаты терминала: 1–4 цифры, без ведущего нуля и не «0».
 * Терминал хранит `05` как `5` и `0` не принимает (шаг 210).
 */
const intercomNumberValueSchema = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{0,3}$/, 'Номер — от 1 до 4 цифр, без нуля впереди');

const intercomNumberNameSchema = z.string().trim().min(1, 'Укажите название').max(64, 'Не длиннее 64 символов');

/**
 * Создание и изменение номера — одна схема: состав сохраняется целиком.
 * `allTerminals: true` очищает списки устройств и зон — они тогда не используются.
 */
export const intercomNumberInputSchema = z
  .object({
    number: intercomNumberValueSchema,
    name: intercomNumberNameSchema,
    canOpenDoor: z.boolean(),
    allTerminals: z.boolean(),
    recipientIds: z
      .array(entityIdSchema)
      .min(1, 'Укажите адресата')
      .max(INTERCOM_NUMBER_RECIPIENT_LIMIT, 'Не больше 16 адресатов'),
    deviceIds: z.array(entityIdSchema).max(500).default([]),
    territoryIds: z.array(z.number().int().positive()).max(500).default([]),
  })
  .superRefine((value, ctx) => {
    if (new Set(value.recipientIds).size !== value.recipientIds.length) {
      ctx.addIssue({ code: 'custom', path: ['recipientIds'], message: 'Адресат указан дважды' });
    }
    if (value.allTerminals) return;
    if (new Set(value.deviceIds).size !== value.deviceIds.length) {
      ctx.addIssue({ code: 'custom', path: ['deviceIds'], message: 'Терминал указан дважды' });
    }
    if (new Set(value.territoryIds).size !== value.territoryIds.length) {
      ctx.addIssue({ code: 'custom', path: ['territoryIds'], message: 'Зона указана дважды' });
    }
    if (value.deviceIds.length === 0 && value.territoryIds.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['deviceIds'], message: 'Выберите терминалы или зоны' });
    }
  })
  .transform((value) => (value.allTerminals ? { ...value, deviceIds: [], territoryIds: [] } : value));

export type IntercomNumberInput = z.infer<typeof intercomNumberInputSchema>;

/** Общая настройка «кнопка „Центр“ звонит на номер». `null` — не назначена. */
export const intercomSettingsInputSchema = z.object({
  centerNumberId: entityIdSchema.nullable(),
});

export type IntercomSettingsInput = z.infer<typeof intercomSettingsInputSchema>;

/**
 * Номер «Центра» у одного терминала. `inherit: true` удаляет строку —
 * терминал берёт общую настройку; `centerNumberId` при этом не смотрится.
 */
export const intercomDeviceCenterInputSchema = z.object({
  centerNumberId: entityIdSchema.nullable(),
  inherit: z.boolean(),
});

export type IntercomDeviceCenterInput = z.infer<typeof intercomDeviceCenterInputSchema>;

/** Адресат в карточке номера. Деактивированная учётная запись остаётся, `isActive: false`. */
export interface IntercomNumberRecipientView {
  userId: string;
  displayName: string;
  isActive: boolean;
}

/** Номер в списке справочника. */
export interface IntercomNumberView {
  id: string;
  number: string;
  name: string;
  canOpenDoor: boolean;
  allTerminals: boolean;
  recipients: IntercomNumberRecipientView[];
  devices: Array<{ deviceId: string; name: string }>;
  territories: Array<{ territoryId: number; name: string }>;
  /** Сколько терминалов получат этот номер при заливке. */
  terminalCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Кнопка «Центр»: общая настройка и замены у терминалов (строки нет — замены нет). */
export interface IntercomSettingsView {
  centerNumberId: string | null;
  deviceOverrides: Array<{ deviceId: string; centerNumberId: string | null }>;
}

/** Номер на карточке учётной записи — без списков терминалов (право только `users.view`). */
/** Номер в списке фильтра правила рассылки (шаг 180): без адресатов и настроек. */
export interface IntercomNumberOption {
  id: string;
  number: string;
  name: string;
}

export interface UserIntercomNumber {
  id: string;
  number: string;
  name: string;
  canOpenDoor: boolean;
}
