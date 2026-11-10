import { Inject, Injectable } from '@nestjs/common';
import {
  STORAGE_FILE_STORE_FIELDS,
  STORAGE_FILE_STORES,
  type StorageDatabaseUsage,
  type StorageEventsUsage,
  type StorageFileStore,
  type StorageFilesUsage,
  type StorageOverview,
  type StoragePreview,
  type StorageRemoved,
  type StorageSettings,
  type StorageSettingsValues,
  type StorageSweepPreview,
} from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { SYSTEM_METRICS_SOURCE, type SystemMetricsSource } from '../system/metrics/system-metrics.source';
import { StorageFilesRegistry } from './storage-files.registry';
import { StorageUsageRepository, type EventsPartitionUsage } from './storage-usage.repository';

/** Замер хранилища живёт столько; уборка хранилища сбрасывает его раньше (ADR-0047, п. 20). */
export const STORAGE_USAGE_CACHE_MS = 10 * 60_000;

type CachedMeasure = { at: number; result: Promise<StorageFilesUsage> };

/**
 * Сколько места занимает каждая часть данных и что удалит новый срок (шаг 233,
 * ADR-0047, п. 4, 20). Только чтение: каталог Postgres, `statfs` и обход папок
 * дней. Обход дорог на SD (кадры — сотни тысяч файлов), поэтому он кэшируется
 * на 10 минут по хранилищу, сбрасывается после каждой его уборки, а
 * одновременные запросы ждут один обход.
 */
@Injectable()
export class StorageUsageService {
  private readonly cache = new Map<StorageFileStore, CachedMeasure>();
  private readonly subscribed = new Set<StorageFileStore>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: StorageUsageRepository,
    private readonly files: StorageFilesRegistry,
    private readonly config: AppConfigService,
    @Inject(SYSTEM_METRICS_SOURCE) private readonly system: SystemMetricsSource,
  ) {}

  /** `GET /storage`: сроки — от вызывающего (`StorageSettingsService.view()`), без цикла сервисов. */
  async overview(settings: StorageSettings, now: Date = new Date()): Promise<StorageOverview> {
    const [disk, database, ...measured] = await Promise.all([
      // Тот же statfs, что у мониторинга сервера и health: диск каталога данных.
      this.system.disk(this.config.photoStorageDir),
      this.database(now),
      ...STORAGE_FILE_STORES.map((store) => this.measure(store, now.getTime())),
    ]);
    const files = Object.fromEntries(STORAGE_FILE_STORES.map((store, i) => [store, measured[i]!])) as Record<
      StorageFileStore,
      StorageFilesUsage
    >;
    return {
      settings,
      disk: disk === null ? null : { totalBytes: disk.totalBytes, freeBytes: disk.availableBytes },
      database,
      files,
    };
  }

  /** База и журнал по партициям; архива пока нет (шаг 235). */
  async database(now: Date = new Date()): Promise<StorageDatabaseUsage> {
    const [databaseBytes, partitions] = await Promise.all([
      this.repository.databaseBytes(this.prisma),
      this.repository.partitions(this.prisma, 'events'),
    ]);
    return { databaseBytes: Number(databaseBytes), events: eventsUsage(partitions, now), archive: null };
  }

  /**
   * Замер хранилища из кэша: в течение `STORAGE_USAGE_CACHE_MS` и до его уборки
   * повторный запрос каталог не обходит. Обход идёт — следующий запрос ждёт его.
   */
  measure(store: StorageFileStore, now: number = Date.now()): Promise<StorageFilesUsage> {
    this.subscribe(store);
    const cached = this.cache.get(store);
    if (cached !== undefined && now - cached.at < STORAGE_USAGE_CACHE_MS) return cached.result;

    const entry: CachedMeasure = { at: now, result: this.files.get(store).measure() };
    this.cache.set(store, entry);
    // Сбой обхода не кэшируется: следующий запрос попробует снова.
    entry.result.catch(() => {
      if (this.cache.get(store) === entry) this.cache.delete(store);
    });
    return entry.result;
  }

  /**
   * Что удалят новые сроки (ADR-0047, п. 4): по хранилищу, у которого срок
   * **уменьшается**, — предпросмотр уборки с новым сроком; у остальных — `null`.
   * Срок 0 у оригиналов меньше любого — «удалится всё».
   */
  async preview(prev: StorageSettingsValues, next: StorageSettingsValues, now: number = Date.now()): Promise<StoragePreview> {
    const previews = await Promise.all(
      STORAGE_FILE_STORES.map((store): Promise<StorageSweepPreview | null> => {
        const field = STORAGE_FILE_STORE_FIELDS[store];
        const from = prev[field];
        const to = next[field];
        if (from === null || to === null || to >= from) return Promise.resolve(null);
        return this.files.get(store).previewSweep(to, now);
      }),
    );
    const files = Object.fromEntries(STORAGE_FILE_STORES.map((store, i) => [store, previews[i]!])) as Record<
      StorageFileStore,
      StorageSweepPreview | null
    >;
    return { files, archive: null };
  }

  /** Итог предпросмотра для аудита: только хранилища, где есть что удалять. */
  static removed(preview: StoragePreview): StorageRemoved[] {
    return STORAGE_FILE_STORES.flatMap((store) => {
      const item = preview.files[store];
      return item === null ? [] : [{ store, files: item.files, bytes: item.bytes }];
    });
  }

  /** Уборка хранилища сбрасывает его замер: занятое место изменилось. */
  private subscribe(store: StorageFileStore): void {
    if (this.subscribed.has(store)) return;
    this.subscribed.add(store);
    this.files.get(store).onSwept(() => this.cache.delete(store));
  }
}

/**
 * Журнал по партициям: байты и оценка строк — суммой, месяцы — по нижним
 * границам. У ни разу не анализированной партиции `reltuples = -1` — это 0.
 * Партиции, созданные наперёд (будущие месяцы), в «самый новый месяц» не идут.
 */
export function eventsUsage(partitions: readonly EventsPartitionUsage[], now: Date): StorageEventsUsage {
  const currentMonth = now.toISOString().slice(0, 7);
  let bytes = 0;
  let estimatedRows = 0;
  let oldestMonth: string | null = null;
  let newestMonth: string | null = null;
  for (const partition of partitions) {
    bytes += Number(partition.bytes);
    estimatedRows += Math.max(0, Math.round(partition.reltuples));
    const month = partition.lowerBound.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    if (oldestMonth === null || month < oldestMonth) oldestMonth = month;
    if (month <= currentMonth && (newestMonth === null || month > newestMonth)) newestMonth = month;
  }
  return { bytes, estimatedRows, oldestMonth, newestMonth };
}
