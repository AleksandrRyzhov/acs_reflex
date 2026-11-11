import type { ArchiveJob, StorageArchivePreview } from './archive';
import type { StorageGrowth } from './forecast';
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

/** Месяц журнала `ГГГГ-ММ` и оценка его строк (`reltuples` партиции). */
export type StorageEventsMonth = { month: string; estimatedRows: number };

/**
 * Журнал событий по партициям: байты (`pg_total_relation_size`), оценка строк
 * (`reltuples`, «≈» — `count(*)` на Pi читал бы годами), месяцы `ГГГГ-ММ`
 * самой старой и самой новой партиции (созданные наперёд будущие месяцы не в счёт).
 * `months` — те же месяцы по возрастанию, с оценкой строк каждого (шаг 238):
 * экран считает по ним итог окна переноса и возврата без отдельного запроса.
 */
export type StorageEventsUsage = {
  bytes: number;
  estimatedRows: number;
  oldestMonth: string | null;
  newestMonth: string | null;
  months: StorageEventsMonth[];
};

export type StorageDatabaseUsage = {
  /** `pg_database_size` — вся база, вместе с журналом. */
  databaseBytes: number;
  /** Оперативный журнал `events`. */
  events: StorageEventsUsage;
  /** Архив журнала `events_archive` (шаг 235); `null` — в архиве нет ни одного месяца. */
  archive: StorageEventsUsage | null;
  /** Граница архива `ГГГГ-ММ-01` — первый месяц не в архиве (ADR-0047, п. 11); `null` — архив пуст. */
  boundary: string | null;
};

/** Ответ `GET /storage` (шаг 233). */
export type StorageOverview = {
  settings: StorageSettings;
  /** Карта памяти с каталогом данных; `null` — ОС не ответила. `freeBytes` — доступно процессу, как у `df`. */
  disk: { totalBytes: number; freeBytes: number } | null;
  database: StorageDatabaseUsage;
  /** Последняя задача переноса или возврата (шаг 235); `null` — с запуска сервера задач не было. */
  job: ArchiveJob | null;
};

/**
 * Ответ `GET /storage/files` (шаг 244): медленная часть обзора — обход папок дней
 * (на Pi — секунды) и скорость роста за последние дни (шаг 241, ADR-0048), по
 * которой `forecastStorageFill` считает прогноз.
 */
export type StorageFilesOverview = {
  files: Record<StorageFileStore, StorageFilesUsage>;
  growth: StorageGrowth;
};

/**
 * Ответ `POST /storage/settings/preview` (ADR-0047, п. 4): по хранилищу, у
 * которого срок уменьшается, — что удалит уборка с новым сроком; у остальных
 * и там, где удалять нечего, — `null`. `archive` — что унёс бы автоархив с новым
 * сроком (шаг 235); `null` — срок не меняется, автоархив выключен или переносить нечего.
 */
export type StoragePreview = {
  files: Record<StorageFileStore, StorageSweepPreview | null>;
  archive: StorageArchivePreview | null;
};
