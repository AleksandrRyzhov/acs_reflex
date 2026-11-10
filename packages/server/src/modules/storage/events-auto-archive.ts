import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { addArchiveMonths, archiveMonthOf, isAppException, type ArchiveJob } from '@reflex/shared';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { EventsArchiveJobs } from './events-archive-jobs';
import { StorageSettingsService } from './storage-settings.service';
import { STORAGE_CLOCK, type StorageClock } from './storage-clock';

/** Токен DI периода проверки автоархива — тест не ждёт реальный час. */
export const EVENTS_AUTO_ARCHIVE_INTERVAL_MS = 'EVENTS_AUTO_ARCHIVE_INTERVAL_MS';

export const DEFAULT_EVENTS_AUTO_ARCHIVE_INTERVAL_MS = 60 * 60_000;

/** Ночное окно автоархива по часам сервера: с 02:00 до 05:00 (ADR-0047, п. 15). */
const NIGHT_FROM_HOUR = 2;
const NIGHT_TO_HOUR = 5;

/**
 * Автоархив журнала (шаг 235, ADR-0047, п. 15): раз в час, ночью, переносит в
 * архив месяцы, целиком старше «начало текущего месяца (UTC) − N месяцев» из
 * настроек. Плюс одна проверка сразу после смены срока на экране — решение
 * человека не ждёт ночи. Это та же задача, что у кнопки, с `actor: null`.
 *
 * Сбой — строка лога (её пишет задача) и `events.archiveFailing` в health до
 * первой удачной задачи автоархива; повтор — следующей ночью.
 */
@Injectable()
export class EventsAutoArchive implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsAutoArchive.name);
  private readonly work = new BackgroundWork();
  private timer: ReturnType<typeof setInterval> | undefined;
  private failing = false;
  /** Последняя проверка после смены срока — тест ждёт её, а не таймер. */
  private lastCheck: Promise<unknown> = Promise.resolve();
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    private readonly jobs: EventsArchiveJobs,
    private readonly settings: StorageSettingsService,
    @Inject(STORAGE_CLOCK) private readonly clock: StorageClock,
    @Inject(EVENTS_AUTO_ARCHIVE_INTERVAL_MS) private readonly intervalMs: number,
  ) {}

  onModuleInit(): void {
    this.unsubscribe.push(
      this.jobs.onFinished((job) => {
        if (job.actor === null && job.kind === 'archive') this.failing = job.status === 'failed';
      }),
      this.settings.onChange((prev, next) => {
        if (prev.eventsArchiveAfterMonths === next.eventsArchiveAfterMonths) return;
        this.lastCheck = this.work.run(() => this.check({ anyHour: true })) ?? Promise.resolve();
      }),
    );
    this.timer = setInterval(() => void this.work.run(() => this.check()), this.intervalMs);
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    for (const unsubscribe of this.unsubscribe) unsubscribe();
    await this.work.stop();
  }

  /** Дождаться проверки, начатой сменой срока. */
  async settled(): Promise<void> {
    await this.lastCheck;
  }

  /** Признак для health: последняя задача автоархива не удалась. */
  get isFailing(): boolean {
    return this.failing;
  }

  /**
   * Одна проверка. `anyHour` — после смены срока, без ночного окна. Ответ —
   * запущенная задача; `null` — автоархив выключен, не ночь, переносить нечего
   * или уже идёт другая задача (тик пропускается).
   */
  async check(options: { anyHour?: boolean } = {}): Promise<ArchiveJob | null> {
    const afterMonths = this.settings.current().eventsArchiveAfterMonths;
    if (afterMonths === null) return null;
    const now = this.clock.now();
    const hour = now.getHours();
    if (!options.anyHour && (hour < NIGHT_FROM_HOUR || hour >= NIGHT_TO_HOUR)) return null;

    const before = addArchiveMonths(archiveMonthOf(now), -afterMonths);
    try {
      return await this.jobs.start({ kind: 'archive', before }, null);
    } catch (error) {
      if (isAppException(error) && (error.code === 'storage.archiveBusy' || error.code === 'storage.archiveNothingToMove')) {
        return null;
      }
      this.failing = true;
      this.logger.error('Events auto-archive failed to start', error instanceof Error ? error.stack : String(error));
      return null;
    }
  }
}
