import type { UseFormReturnType } from '@mantine/form';
import {
  STORAGE_LIMITS,
  STORAGE_SETTINGS_FIELDS,
  isStorageValueInRange,
  type StoragePreview,
  type StorageSettingsValues,
} from '@reflex/shared';

/**
 * Форма сроков вкладки «Хранение» (шаг 238): все четыре срока сохраняются одним
 * `PUT /storage/settings`. Имена числовых полей — как в теле запроса: ошибки
 * схемы и `fieldErrors` сервера ложатся под свои поля без перевода имён.
 * «Хранить оригиналы» и «автоархив» — переключатели рядом с числом: выключенное
 * значение (`0` и `null`) в поле ввода не показывается.
 */
export interface StorageFormValues {
  passagePhotosRetentionDays: number | string;
  intercomSnapshotsRetentionDays: number | string;
  reportOriginalsKeep: boolean;
  reportOriginalsRetentionDays: number | string;
  eventsArchiveEnabled: boolean;
  eventsArchiveAfterMonths: number | string;
}

export type StorageForm = UseFormReturnType<StorageFormValues>;

export function formValuesOf(settings: StorageSettingsValues): StorageFormValues {
  const originals = settings.reportOriginalsRetentionDays;
  const archive = settings.eventsArchiveAfterMonths;
  return {
    passagePhotosRetentionDays: settings.passagePhotosRetentionDays,
    intercomSnapshotsRetentionDays: settings.intercomSnapshotsRetentionDays,
    reportOriginalsKeep: originals !== STORAGE_LIMITS.reportOriginalsRetentionDays.off,
    reportOriginalsRetentionDays:
      originals === STORAGE_LIMITS.reportOriginalsRetentionDays.off
        ? STORAGE_LIMITS.reportOriginalsRetentionDays.defaultValue
        : originals,
    eventsArchiveEnabled: archive !== null,
    eventsArchiveAfterMonths: archive ?? STORAGE_LIMITS.eventsArchiveAfterMonths.defaultValue,
  };
}

/** Пустое поле — `NaN`: схема покажет ошибку под ним, а не «обязательное поле» без смысла. */
function numberOf(value: number | string): number {
  return typeof value === 'number' ? value : Number.NaN;
}

export function toStorageDto(values: StorageFormValues): StorageSettingsValues {
  return {
    passagePhotosRetentionDays: numberOf(values.passagePhotosRetentionDays),
    intercomSnapshotsRetentionDays: numberOf(values.intercomSnapshotsRetentionDays),
    reportOriginalsRetentionDays: values.reportOriginalsKeep
      ? numberOf(values.reportOriginalsRetentionDays)
      : STORAGE_LIMITS.reportOriginalsRetentionDays.off,
    eventsArchiveAfterMonths: values.eventsArchiveEnabled ? numberOf(values.eventsArchiveAfterMonths) : null,
  };
}

/** Есть ли в предпросмотре удаление файлов; перенос в архив — отдельно (`preview.archive`). */
export function previewRemovesFiles(preview: StoragePreview): boolean {
  return Object.values(preview.files).some((item) => item !== null && item.files > 0);
}

/** Нужно ли подтверждение: что-то удалится или уйдёт в архив. */
export function previewNeedsConfirm(preview: StoragePreview): boolean {
  return previewRemovesFiles(preview) || (preview.archive !== null && preview.archive.months.length > 0);
}

/**
 * Сроки для прогноза «с новыми сроками» (шаг 243): введённые, а недописанное или
 * вне диапазона поле — сохранённое. Прогноз не гаснет, пока человек печатает.
 */
export function draftSettings(values: StorageFormValues, saved: StorageSettingsValues): StorageSettingsValues {
  const dto = toStorageDto(values);
  const draft = { ...saved };
  for (const field of STORAGE_SETTINGS_FIELDS) {
    if (isStorageValueInRange(field, dto[field])) (draft as Record<string, number | null>)[field] = dto[field];
  }
  return draft;
}
