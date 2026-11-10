import { DEFAULT_STORAGE_SETTINGS, type StorageSettingsValues } from '@reflex/shared';
import type { PrismaService } from '../database/prisma.service';
import { StorageSettingsService, type StorageSettingsListener } from '../modules/storage/storage-settings.service';
import type { E2eApp } from './e2e-app';

/**
 * Задаёт сроки хранения в тесте (шаг 232) — вместо прежних полей `test-app-config`.
 *
 * - `app` — пишет строку и перечитывает её сервисом: новые сроки действуют сразу,
 *   слушатели хранилищ запускают уборку (как после `PUT`, но без аудита);
 * - `prisma` — до создания приложения: сервис прочитает строку при запуске.
 */
export async function setStorageSettings(
  target: E2eApp | PrismaService,
  values: Partial<StorageSettingsValues>,
): Promise<void> {
  const prisma = 'prisma' in target ? target.prisma : target;
  const current = (await prisma.storageSettings.findUnique({ where: { id: 1 } })) ?? DEFAULT_STORAGE_SETTINGS;
  const row = {
    passagePhotosRetentionDays: current.passagePhotosRetentionDays,
    intercomSnapshotsRetentionDays: current.intercomSnapshotsRetentionDays,
    reportOriginalsRetentionDays: current.reportOriginalsRetentionDays,
    eventsArchiveAfterMonths: current.eventsArchiveAfterMonths,
    ...values,
    updatedAt: new Date(),
  };
  await prisma.storageSettings.upsert({ where: { id: 1 }, create: { id: 1, ...row }, update: row });
  if ('prisma' in target) {
    await target.get(StorageSettingsService).reload();
  }
}

/** Подделка сервиса для unit-тестов хранилищ: сроки в памяти, `set` зовёт слушателей. */
export type FakeStorageSettings = StorageSettingsService & { set(values: Partial<StorageSettingsValues>): void };

export function fakeStorageSettings(values: Partial<StorageSettingsValues> = {}): FakeStorageSettings {
  let current: StorageSettingsValues = { ...DEFAULT_STORAGE_SETTINGS, ...values };
  const listeners = new Set<StorageSettingsListener>();
  const fake = {
    current: () => current,
    onChange: (listener: StorageSettingsListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: Partial<StorageSettingsValues>) => {
      const prev = current;
      current = { ...current, ...next };
      for (const listener of listeners) listener(prev, current);
    },
  };
  return fake as unknown as FakeStorageSettings;
}
