import {
  EVENT_CATALOG,
  NOTIFICATION_TRIGGERS,
  acsCategoryOf,
  isAcsJournalType,
  permissionFeature,
  type FeatureName,
  type Features,
  type JournalType,
  type NotificationTrigger,
  type StorageFileStore,
} from '@reflex/shared';

/**
 * Что в интерфейсе принадлежит скрываемой функции (ADR-0052). Чистые функции
 * без React: фильтры экранов (`nav-items`, `permission-form`, `rule-form`,
 * `storage-form`, фильтр журнала) берут принадлежность отсюда, а состояние
 * функций — из `useFeatures()`.
 */

/** Пока ответа /auth/me нет — всё выключено. */
export const NO_FEATURES: Features = { intercom: false };

/** `null` — элемент не принадлежит ни одной скрываемой функции: виден всегда. */
export function isFeatureOn(feature: FeatureName | null, features: Features): boolean {
  return feature === null || features[feature];
}

/** Событие рассылки — по праву, без которого его не выбрать (`intercomCall` → `intercom.use` → домофония). */
export function notificationTriggerFeature(trigger: NotificationTrigger): FeatureName | null {
  return permissionFeature(NOTIFICATION_TRIGGERS[trigger].requiredPermission);
}

/**
 * Тип журнала: категория событий терминала «Домофон» (кнопка «Центр») и записи
 * группы каталога «Домофония» — в том числе видео и разговор под `devices.view`,
 * которые правами не прячутся.
 */
export function journalTypeFeature(type: JournalType): FeatureName | null {
  if (isAcsJournalType(type)) return acsCategoryOf(type) === 'intercom' ? 'intercom' : null;
  return EVENT_CATALOG[type].group === 'intercom' ? 'intercom' : null;
}

const FILE_STORE_FEATURES: Record<StorageFileStore, FeatureName | null> = {
  passagePhotos: null,
  intercomSnapshots: 'intercom',
  reportOriginals: null,
};

/** Хранилище файлов «Хранения»: снимки звонящих — домофония. */
export function fileStoreFeature(store: StorageFileStore): FeatureName | null {
  return FILE_STORE_FEATURES[store];
}
