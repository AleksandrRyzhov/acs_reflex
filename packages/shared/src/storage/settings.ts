import { z } from 'zod';

/**
 * Границы сроков хранения (шаг 232, ADR-0047, п. 1) — одна таблица на всё:
 * из неё Zod-схема ниже, первая запись строки на сервере (значение `.env`
 * вне диапазона — по умолчанию) и CHECK `storage_settings_<колонка>_range`
 * в миграции `storage_settings` (там — те же числа руками).
 *
 * - `off` — значение «выключено» вне диапазона: `0` у оригиналов (не хранить),
 *   `null` у автоархива;
 * - `defaultValue` — для объекта на ~500 человек: 90 дней кадров ≈ 6 ГБ (ADR-0047, п. 1).
 */
export const STORAGE_LIMITS = {
  /** Кадры проходов, дней. */
  passagePhotosRetentionDays: { min: 7, max: 1095, defaultValue: 90 },
  /** Снимки звонящих у пропущенных вызовов, дней. */
  intercomSnapshotsRetentionDays: { min: 7, max: 1095, defaultValue: 90 },
  /** Оригиналы PDF документов отчётов, дней; `0` — не хранить. */
  reportOriginalsRetentionDays: { min: 30, max: 3650, defaultValue: 365, off: 0 },
  /** Автоархив событий старше N месяцев; `null` — выключен. */
  eventsArchiveAfterMonths: { min: 3, max: 120, defaultValue: 36, off: null },
} as const;

export type StorageSettingsField = keyof typeof STORAGE_LIMITS;

export const STORAGE_SETTINGS_FIELDS = Object.keys(STORAGE_LIMITS) as StorageSettingsField[];

/** Значение в допустимом диапазоне поля (вместе со значением «выключено»). */
export function isStorageValueInRange(field: StorageSettingsField, value: number | null): boolean {
  const limits = STORAGE_LIMITS[field];
  if ('off' in limits && value === limits.off) return true;
  return value !== null && Number.isInteger(value) && value >= limits.min && value <= limits.max;
}

function days(field: 'passagePhotosRetentionDays' | 'intercomSnapshotsRetentionDays') {
  const { min, max } = STORAGE_LIMITS[field];
  const message = `Срок — от ${min} до ${max} дней`;
  return z.number().int(message).min(min, message).max(max, message);
}

const originals = STORAGE_LIMITS.reportOriginalsRetentionDays;
const originalsMessage = `Срок — 0 (не хранить) или от ${originals.min} до ${originals.max} дней`;
const archive = STORAGE_LIMITS.eventsArchiveAfterMonths;
const archiveMessage = `Срок автоархива — от ${archive.min} до ${archive.max} месяцев`;

/** `PUT /storage/settings`: все четыре срока сразу (ADR-0047, п. 1). */
export const storageSettingsSchema = z.object({
  passagePhotosRetentionDays: days('passagePhotosRetentionDays'),
  intercomSnapshotsRetentionDays: days('intercomSnapshotsRetentionDays'),
  reportOriginalsRetentionDays: z
    .number()
    .int(originalsMessage)
    .refine((value) => isStorageValueInRange('reportOriginalsRetentionDays', value), originalsMessage),
  eventsArchiveAfterMonths: z.number().int(archiveMessage).min(archive.min, archiveMessage).max(archive.max, archiveMessage).nullable(),
});

export type StorageSettingsValues = z.infer<typeof storageSettingsSchema>;

/** Значения по умолчанию — для первого запуска без `.env`. */
export const DEFAULT_STORAGE_SETTINGS: StorageSettingsValues = {
  passagePhotosRetentionDays: STORAGE_LIMITS.passagePhotosRetentionDays.defaultValue,
  intercomSnapshotsRetentionDays: STORAGE_LIMITS.intercomSnapshotsRetentionDays.defaultValue,
  reportOriginalsRetentionDays: STORAGE_LIMITS.reportOriginalsRetentionDays.defaultValue,
  eventsArchiveAfterMonths: STORAGE_LIMITS.eventsArchiveAfterMonths.defaultValue,
};

/** Изменённое поле — для аудита `storage.settingsChanged` (ADR-0047, п. 6). */
export type StorageSettingsChange = { field: StorageSettingsField; from: number | null; to: number | null };

/** Изменённые поля по порядку `STORAGE_SETTINGS_FIELDS`; пусто — ничего не изменилось. */
export function storageSettingsChanges(prev: StorageSettingsValues, next: StorageSettingsValues): StorageSettingsChange[] {
  return STORAGE_SETTINGS_FIELDS.filter((field) => prev[field] !== next[field]).map((field) => ({
    field,
    from: prev[field],
    to: next[field],
  }));
}

/** Ответ `GET`/`PUT /storage/settings`. `updatedBy` — `null`: строку создал сервер, или оператор удалён. */
export type StorageSettings = StorageSettingsValues & {
  updatedAt: string;
  updatedBy: { id: string; name: string } | null;
};
