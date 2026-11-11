import type {
  ArchiveJob,
  ArchiveStartDto,
  RestoreStartDto,
  StorageFilesOverview,
  StorageOverview,
  StoragePreview,
  StorageSettings,
  StorageSettingsValues,
} from '@reflex/shared';
import { api } from './client';

/** Хранение данных (шаги 232–235, экран — шаг 238): обзор, сроки, предпросмотр, перенос журнала в архив. */
export const storageApi = {
  overview: () => api.get<StorageOverview>('/storage'),
  /** Медленная часть обзора — обход папок и рост (шаг 244). */
  files: () => api.get<StorageFilesOverview>('/storage/files'),
  // Задачи не было — Nest отвечает на `null` пустым телом; TanStack Query не принимает `undefined`.
  job: async () => (await api.get<ArchiveJob | null | undefined>('/storage/events-archive/job')) ?? null,
  preview: (dto: StorageSettingsValues) => api.post<StoragePreview>('/storage/settings/preview', dto),
  saveSettings: (dto: StorageSettingsValues) => api.put<StorageSettings>('/storage/settings', dto),
  archive: (dto: ArchiveStartDto) => api.post<ArchiveJob>('/storage/events-archive/archive', dto),
  restore: (dto: RestoreStartDto) => api.post<ArchiveJob>('/storage/events-archive/restore', dto),
};
