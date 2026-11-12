import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppException, SYSTEM_METRICS_EVENT } from '@reflex/shared';
import type { Response } from 'express';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { AppConfigService } from '../../../config/app-config.service';
import { EventLoopLagMonitor } from '../event-loop/event-loop-lag-monitor';
import { SystemMetricsSampler } from './system-metrics.sampler';
import { SYSTEM_METRICS_SOURCE, type SystemMetricsSource } from './system-metrics.source';

/** Токен DI периода кадров — тест подменяет его, чтобы не ждать две секунды. */
export const SYSTEM_METRICS_INTERVAL = 'SYSTEM_METRICS_INTERVAL';

/**
 * Зрителей разом. Вкладку смотрит администратор, а не пост охраны: десяток —
 * уже с запасом; больше — кто-то открыл её в цикле.
 */
const MAX_VIEWERS = 20;
const MAX_VIEWERS_PER_USER = 5;

interface Viewer {
  readonly userId: string;
  readonly response: Response;
}

type Unsubscribe = () => void;

/**
 * Поток мониторинга (ADR-0028): кадр с показаниями сервера раз в интервал
 * всем, кто открыл вкладку «Мониторинг». Снимки делаются, только пока есть
 * хотя бы один зритель: последний ушёл — таймер останавливается, сервер не
 * делает ничего.
 *
 * Отдельно от общего потока (`SseHub`): тот несёт только сигналы «перечитай»
 * и открыт у каждого вошедшего, а здесь — сами данные и лишь у тех, кто смотрит.
 * Права проверяет AccessGuard при подключении; их отзыв, отключение и удаление
 * пользователя закрывают его потоки — дальше кадры ему не уходят.
 */
@Injectable()
export class SystemMetricsStream implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SystemMetricsStream.name);
  private readonly viewers = new Map<string, Viewer>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private sampler: SystemMetricsSampler | null = null;
  /** Последний кадр — новому зрителю сразу, не дожидаясь следующего. */
  private lastFrame: string | null = null;
  private sampling = false;

  constructor(
    @Inject(SYSTEM_METRICS_SOURCE) private readonly source: SystemMetricsSource,
    @Inject(SYSTEM_METRICS_INTERVAL) private readonly intervalMs: number,
    private readonly config: AppConfigService,
    private readonly domainEvents: DomainEventsService,
    private readonly eventLoopLag: EventLoopLagMonitor,
  ) {}

  onModuleInit(): void {
    const closeUser = ({ userId }: { userId: string }): void => this.closeUser(userId);
    this.unsubscribes.push(
      this.domainEvents.on('user.permissionsChanged', closeUser),
      this.domainEvents.on('user.deactivated', closeUser),
      this.domainEvents.on('user.deleted', closeUser),
    );
  }

  onModuleDestroy(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    for (const viewer of this.viewers.values()) viewer.response.end();
    this.viewers.clear();
    this.stop();
  }

  /** Бросает AppException до открытия потока — ответ уйдёт обычным JSON. */
  assertCapacity(userId: string): void {
    const perUser = [...this.viewers.values()].filter((viewer) => viewer.userId === userId).length;
    if (this.viewers.size >= MAX_VIEWERS || perUser >= MAX_VIEWERS_PER_USER) {
      throw new AppException('sse.tooManyConnections');
    }
  }

  add(id: string, viewer: Viewer): void {
    this.viewers.set(id, viewer);
    if (this.lastFrame !== null) write(viewer.response, this.lastFrame);
    if (this.timer === null) this.start();
  }

  remove(id: string): void {
    if (!this.viewers.delete(id)) return;
    if (this.viewers.size === 0) this.stop();
  }

  /** Число зрителей и идёт ли снятие показаний — для тестов. */
  get state(): { viewers: number; running: boolean } {
    return { viewers: this.viewers.size, running: this.timer !== null };
  }

  private start(): void {
    this.sampler = new SystemMetricsSampler(this.source, this.config.photoStorageDir, () => this.eventLoopLag.current());
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  private stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.sampler = null;
    this.lastFrame = null;
  }

  private async tick(): Promise<void> {
    // Медленный statfs (диск занят) не должен копить снимки в очередь.
    if (this.sampling) return;
    const sampler = this.sampler;
    if (sampler === null) return;
    this.sampling = true;
    try {
      const metrics = await sampler.sample();
      // Пока снимали, все зрители ушли (или пришли заново — сэмплер новый): кадр не нужен.
      if (this.sampler !== sampler) return;
      this.lastFrame = `event: ${SYSTEM_METRICS_EVENT}\ndata: ${JSON.stringify(metrics)}\n\n`;
      for (const viewer of this.viewers.values()) write(viewer.response, this.lastFrame);
    } catch (error) {
      this.logger.warn(`System metrics sample failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.sampling = false;
    }
  }

  private closeUser(userId: string): void {
    for (const [id, viewer] of this.viewers) {
      if (viewer.userId !== userId) continue;
      viewer.response.end();
      this.remove(id);
    }
  }
}

function write(response: Response, frame: string): void {
  try {
    response.write(frame);
  } catch {
    // Соединение уже мертво — его уберёт 'close' на запросе.
  }
}
