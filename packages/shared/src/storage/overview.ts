import type { StorageSettings, StorageSettingsField } from './settings';

/**
 * Файловые хранилища со сроком (шаг 233, ADR-0047, п. 20): кадры проходов,
 * снимки звонящих, оригиналы PDF. Файлы у всех разложены по дням
 * `ГГГГ/ММ/ДД/`, день — UTC.
 */
export const STORAGE_FILE_STORES = ['passagePhotos', 'intercomSnapshots', 'reportOriginals'] as const;

export type StorageFileStore = (typeof STORAGE_FILE_STORES)[number];

/** Поле срока в `storage_settings`, которое читает хранилище. */
export const STORAGE_FILE_STORE_FIELDS: Record<StorageFileStore, StorageSettingsField> = {
  passagePhotos: 'passagePhotosRetentionDays',
  intercomSnapshots: 'intercomSnapshotsRetentionDays',
  reportOriginals: 'reportOriginalsRetentionDays',
};

/** Занято хранилищем: файлов в папках дней, байт, самый старый день `ГГГГ-ММ-ДД` (`null` — пусто). */
export type StorageFilesUsage = { files: number; bytes: number; oldestDay: string | null };

/** Что удалит уборка с новым сроком: целые дни `fromDay…toDay` (`ГГГГ-ММ-ДД`, включительно). */
export type StorageSweepPreview = { files: number; bytes: number; fromDay: string; toDay: string };

/** Итог предпросмотра по хранилищу для аудита `storage.settingsChanged` (шаг 233, ADR-0047, п. 6). */
export type StorageRemoved = { store: StorageFileStore; files: number; bytes: number };

/**
 * Журнал событий по партициям: байты (`pg_total_relation_size`), оценка строк
 * (`reltuples`, «≈» — `count(*)` на Pi читал бы годами), месяцы `ГГГГ-ММ`
 * самой старой и самой новой партиции (созданные наперёд будущие месяцы не в счёт).
 */
export type StorageEventsUsage = {
  bytes: number;
  estimatedRows: number;
  oldestMonth: string | null;
  newestMonth: string | null;
};

export type StorageDatabaseUsage = {
  /** `pg_database_size` — вся база, вместе с журналом. */
  databaseBytes: number;
  /** Оперативный журнал `events`. */
  events: StorageEventsUsage;
  /** Архив журнала — шаг 235; пока `null`. */
  archive: StorageEventsUsage | null;
};

/** Ответ `GET /storage` (шаг 233). */
export type StorageOverview = {
  settings: StorageSettings;
  /** Карта памяти с каталогом данных; `null` — ОС не ответила. `freeBytes` — доступно процессу, как у `df`. */
  disk: { totalBytes: number; freeBytes: number } | null;
  database: StorageDatabaseUsage;
  files: Record<StorageFileStore, StorageFilesUsage>;
};

/**
 * Ответ `POST /storage/settings/preview` (ADR-0047, п. 4): по хранилищу, у
 * которого срок уменьшается, — что удалит уборка с новым сроком; у остальных
 * и там, где удалять нечего, — `null`. Архив — шаг 235; пока `null`.
 */
export type StoragePreview = {
  files: Record<StorageFileStore, StorageSweepPreview | null>;
  archive: null;
};
