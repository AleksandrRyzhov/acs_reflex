import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import {
  addArchiveMonths,
  AppException,
  archiveMonthOf,
  formatErrorMessage,
  isAppException,
  UI_MESSAGES,
  type ArchiveJob,
  type ArchiveJobKind,
} from '@reflex/shared';
import { BackgroundWork } from '../../common/lifecycle/background-work';
import { PrismaService } from '../../database/prisma.service';
import type { AuditActor } from '../audit/audit.writer';
import { EventsArchiveMover } from '../events/events-archive-mover';
import { listJournalPartitions, type JournalPartition, type JournalTable } from '../events/events-partitions.catalog';
import { TransientEventsPublisher } from '../sse/transient-events.publisher';
import { StorageSettingsService } from './storage-settings.service';
import { STORAGE_CLOCK, type StorageClock } from './storage-clock';

/** Что перенести: в архив — месяцы до `before` (не включая), из архива — месяцы с `from` (включая). */
export type ArchiveJobRequest = { kind: 'archive'; before: string } | { kind: 'restore'; from: string };

/** Слушатель конца задачи — и удачного, и со сбоем (автоархив ведёт по нему признак health). */
export type ArchiveJobListener = (job: ArchiveJob) => void;

/**
 * Задача переноса месяцев журнала в архив и возврата (шаг 235, ADR-0047, п. 11,
 * 12, 14). Одна за раз, в памяти; последняя помнится до следующей. Месяцы идут
 * по одному через `EventsArchiveMover`, в фоне (`BackgroundWork`), а `POST`
 * отвечает сразу. Сбой месяца останавливает задачу: перенесённые раньше
 * остаются — это корректное состояние, архив по-прежнему «самые старые подряд».
 */
@Injectable()
export class EventsArchiveJobs implements OnModuleDestroy {
  private readonly logger = new Logger(EventsArchiveJobs.name);
  private readonly work = new BackgroundWork();
  private readonly listeners = new Set<ArchiveJobListener>();
  private last: ArchiveJob | null = null;
  /** Проверки и чтение каталога до появления задачи: второй `start` в это время — тоже «занято». */
  private starting = false;
  private running: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mover: EventsArchiveMover,
    private readonly settings: StorageSettingsService,
    private readonly transient: TransientEventsPublisher,
    @Inject(STORAGE_CLOCK) private readonly clock: StorageClock,
  ) {}

  /** Дождаться текущего месяца, следующие не начинать. */
  async onModuleDestroy(): Promise<void> {
    await this.work.stop();
  }

  /** Последняя задача (копия); `null` — с запуска задач не было. */
  job(): ArchiveJob | null {
    return this.last === null ? null : snapshot(this.last);
  }

  /** Конец каждой задачи; возвращает отписку. */
  onFinished(listener: ArchiveJobListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Дождаться конца текущей задачи (тесты, автоархив); задачи нет — сразу. */
  async wait(): Promise<ArchiveJob | null> {
    await this.running;
    return this.job();
  }

  /**
   * Проверки ADR-0047, п. 12, список месяцев и запуск в фоне. `actor: null` —
   * автоархив (система). Ответ — состояние задачи на момент запуска.
   */
  async start(request: ArchiveJobRequest, actor: AuditActor): Promise<ArchiveJob> {
    if (this.starting || this.last?.status === 'running') throw new AppException('storage.archiveBusy');
    this.starting = true;
    try {
      const months = await this.monthsFor(request);
      if (months.length === 0) throw new AppException('storage.archiveNothingToMove');
      const job: ArchiveJob = {
        id: randomUUID(),
        kind: request.kind,
        months,
        done: 0,
        current: null,
        status: 'running',
        startedAt: this.clock.now().toISOString(),
        actor: actor === null ? null : { id: actor.id, name: actor.displayName },
      };
      const run = this.work.run(() => this.run(job, actor));
      // Сервер останавливается — новую задачу не начинать.
      if (run === undefined) throw new Error('EventsArchiveJobs is stopped');
      this.last = job;
      this.running = run;
      return snapshot(job);
    } finally {
      this.starting = false;
    }
  }

  /**
   * Месяцы задачи по порядку переноса: архив — от самого старого оперативного до
   * `before`, возврат — от самого нового архивного вниз до `from`. Так после
   * любого месяца архив остаётся «самыми старыми подряд» (п. 11).
   */
  private async monthsFor(request: ArchiveJobRequest): Promise<string[]> {
    const current = archiveMonthOf(this.clock.now());
    if (request.kind === 'archive') {
      // Текущий и прошлый месяц — табель и догрузка событий терминалов (п. 12).
      const minMonth = addArchiveMonths(current, -1);
      if (request.before > minMonth) {
        const params = { minMonth, latestName: UI_MESSAGES.system.archiveMonthName(addArchiveMonths(minMonth, -1)) };
        throw new AppException('storage.archiveTooRecent', params, {
          fieldErrors: { before: formatErrorMessage('storage.archiveTooRecent', params) },
        });
      }
      return (await this.monthsOf('events')).filter((month) => month < request.before).sort();
    }

    const afterMonths = this.settings.current().eventsArchiveAfterMonths;
    if (afterMonths !== null) {
      // Месяцы раньше границы автоархива следующей ночью ушли бы обратно.
      const autoBoundary = addArchiveMonths(current, -afterMonths);
      if (request.from < autoBoundary) {
        throw new AppException('storage.restoreBelowAutoArchive', {
          autoBoundary,
          autoBoundaryName: UI_MESSAGES.system.archiveMonthName(autoBoundary),
        });
      }
    }
    return (await this.monthsOf('events_archive'))
      .filter((month) => month >= request.from)
      .sort()
      .reverse();
  }

  /** Месяцы `ГГГГ-ММ` партиций таблицы — по верхней границе (партиции помесячные). */
  private async monthsOf(table: JournalTable): Promise<string[]> {
    const partitions: JournalPartition[] = await listJournalPartitions(this.prisma, table);
    return partitions.map((partition) => addArchiveMonths(archiveMonthOf(partition.upperBound), -1));
  }

  private async run(job: ArchiveJob, actor: AuditActor): Promise<void> {
    for (const month of job.months) {
      // Остановка сервера: текущий месяц доделан, следующий не начинается.
      if (this.work.isStopped) return;
      job.current = month;
      try {
        if (job.kind === 'archive') await this.mover.archiveMonth(month, actor);
        else await this.mover.restoreMonth(month, actor);
      } catch (error) {
        this.logger.error(
          `${describe(job.kind)} of ${month} failed, ${job.done} of ${job.months.length} months moved`,
          error instanceof Error ? error.stack : String(error),
        );
        job.status = 'failed';
        job.error = isAppException(error)
          ? { code: error.code, message: error.message }
          : { code: 'common.internal', message: formatErrorMessage('common.internal') };
        this.finish(job);
        return;
      }
      job.done += 1;
      this.transient.publish({
        type: 'storage.archiveProgress',
        progress: { done: job.done, total: job.months.length, month },
      });
    }
    job.current = null;
    job.status = 'done';
    this.finish(job);
  }

  private finish(job: ArchiveJob): void {
    job.finishedAt = this.clock.now().toISOString();
    const result = snapshot(job);
    for (const listener of this.listeners) {
      try {
        listener(result);
      } catch (error) {
        this.logger.error('Archive job listener failed', error instanceof Error ? error.stack : String(error));
      }
    }
  }
}

function describe(kind: ArchiveJobKind): string {
  return kind === 'archive' ? 'Archiving' : 'Restoring';
}

function snapshot(job: ArchiveJob): ArchiveJob {
  return { ...job, months: [...job.months], ...(job.error ? { error: { ...job.error } } : {}) };
}
