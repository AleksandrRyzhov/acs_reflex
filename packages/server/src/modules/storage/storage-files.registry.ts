import { Injectable } from '@nestjs/common';
import type { StorageFileStore, StorageSweepPreview } from '@reflex/shared';
import type { DayFoldersMeasure } from './day-folders';

/** Что хранилище файлов отдаёт экрану «Хранение» (шаг 233). */
export interface MeasuredFileStore {
  /** Обход папок дней — только чтение; с размерами по дням для скорости роста (шаг 241). */
  measure(): Promise<DayFoldersMeasure>;
  /** Что удалила бы уборка с этим сроком — те же дни, что у `sweep`; `null` — ничего. */
  previewSweep(retentionDays: number, now?: number): Promise<StorageSweepPreview | null>;
  /** Подписка на конец каждого прохода уборки; возвращает отписку. */
  onSwept(listener: () => void): () => void;
}

/**
 * Хранилища файлов регистрируются здесь сами, в своём `onModuleInit`: они живут
 * в DevicesModule, IntercomSnapshotsModule и ReportsModule, которые импортируют
 * StorageModule, — обратный импорт был бы циклом модулей.
 */
@Injectable()
export class StorageFilesRegistry {
  private readonly stores = new Map<StorageFileStore, MeasuredFileStore>();

  register(name: StorageFileStore, store: MeasuredFileStore): void {
    this.stores.set(name, store);
  }

  get(name: StorageFileStore): MeasuredFileStore {
    const store = this.stores.get(name);
    if (store === undefined) throw new Error(`File store "${name}" is not registered`);
    return store;
  }
}
