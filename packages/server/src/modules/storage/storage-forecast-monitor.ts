import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { STORAGE_FILE_STORES, forecastStorageFill, type StorageFileStore, type StorageForecast } from '@reflex/shared';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { StorageSettingsService } from './storage-settings.service';
import { StorageUsageService } from './storage-usage.service';

/** Токен DI расписания пересчёта — тест не ждёт реальный час. */
export const STORAGE_FORECAST_TIMING = 'STORAGE_FORECAST_TIMING';

export type StorageForecastTiming = { firstDelayMs: number; intervalMs: number };

/** Первый расчёт — через минуту после запуска (не мешать старту), дальше раз в час. */
export const DEFAULT_STORAGE_FORECAST_TIMING: StorageForecastTiming = { firstDelayMs: 60_000, intervalMs: 60 * 60_000 };

/**
 * Прогноз заполнения карты по **сохранённым** срокам (шаг 242, ADR-0048, п. 10)
 * — для health (`disk.fillingSoon`, `disk.fillingFast`) и рассылки о проблемах
 * сервера. Считается через минуту после запуска, раз в час и после смены сроков;
 * health читает последний итог синхронно. Обход папок — из кэша обзора
 * (`StorageUsageService.measure`), в базу и на карту ничего не пишется.
 */
@Injectable()
export class StorageForecastMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorageForecastMonitor.name);
  private readonly work = new BackgroundWork();
  private first: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private last: StorageForecast | null = null;
  /** Последний пересчёт после смены сроков — тест ждёт его, а не таймер. */
  private lastRefresh: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly usage: StorageUsageService,
    private readonly settings: StorageSettingsService,
    @Inject(STORAGE_FORECAST_TIMING) private readonly timing: StorageForecastTiming,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.settings.onChange(() => {
      this.lastRefresh = this.work.run(() => this.refresh()) ?? Promise.resolve();
    });
    this.first = setTimeout(() => void this.work.run(() => this.refresh()), this.timing.firstDelayMs);
    this.first.unref?.();
    this.timer = setInterval(() => void this.work.run(() => this.refresh()), this.timing.intervalMs);
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    clearTimeout(this.first);
    clearInterval(this.timer);
    this.unsubscribe?.();
    await this.work.stop();
  }

  /** Дождаться пересчёта, начатого сменой сроков. */
  async settled(): Promise<void> {
    await this.lastRefresh;
  }

  /** Последний итог; `null` — ещё не считался или ОС не сообщила место. */
  forecast(): StorageForecast | null {
    return this.last;
  }

  /** Дней до заполнения для health; `null` — прогноза нет (мало данных) или дольше 10 лет. */
  daysLeft(): number | null {
    return this.last?.status === 'ready' ? this.last.daysLeft : null;
  }

  /** Пересчитать сейчас. Сбой — строка лога, прошлый итог остаётся. */
  async refresh(now: Date = new Date()): Promise<StorageForecast | null> {
    try {
      const [overview, filesOverview] = await Promise.all([
        this.usage.overview(this.settings.view(), null, now),
        this.usage.filesOverview(this.settings.current(), now),
      ]);
      if (overview.disk === null) {
        this.last = null;
        return null;
      }
      const files = Object.fromEntries(STORAGE_FILE_STORES.map((store) => [store, filesOverview.files[store].bytes])) as Record<
        StorageFileStore,
        number
      >;
      this.last = forecastStorageFill(
        { freeBytes: overview.disk.freeBytes, files, growth: filesOverview.growth },
        this.settings.current(),
      );
    } catch (error) {
      this.logger.warn(`Storage forecast failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return this.last;
  }
}
