import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import {
  WorkerCanceledError,
  WorkerCrashedError,
  WorkerMemoryError,
  WorkerPoolBusyError,
  WorkerPoolClosedError,
  WorkerTaskError,
} from './worker-errors';
import type { WorkerRequest, WorkerResponse } from './worker-protocol';
import { WORKER_POOL_SETTINGS, type WorkerPoolSettings } from './worker-pool.settings';

/**
 * Приоритет задачи (ADR-0050, п. 4): эвакуационный список при пожаре → оператор у
 * экрана → рассылка по расписанию. Внутри приоритета — по порядку постановки.
 */
export type WorkerPriority = 'urgent' | 'interactive' | 'background';

const PRIORITY_RANK: Readonly<Record<WorkerPriority, number>> = { urgent: 0, interactive: 1, background: 2 };

/** После остановки задачи по памяти — пауза сторожа: RSS опускается не мгновенно. */
const MEMORY_COOLDOWN_MS = 1000;

export interface WorkerRunOptions {
  readonly priority: WorkerPriority;
  readonly signal?: AbortSignal;
}

export interface WorkerPoolStats {
  /** Запущенных потоков (занятых и простаивающих). */
  readonly threads: number;
  readonly busy: number;
  readonly queued: number;
}

interface Job {
  readonly id: number;
  readonly task: string;
  readonly payload: unknown;
  readonly rank: number;
  readonly signal: AbortSignal | undefined;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  onAbort: (() => void) | undefined;
  /** Порядковый номер запуска: из двух задач одного приоритета по памяти останавливается начатая позже. */
  started: number;
  thread: Thread | undefined;
  settled: boolean;
}

interface Thread {
  readonly worker: Worker;
  job: Job | undefined;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Пул фоновых потоков (ADR-0050): тяжёлая работа — сборка PDF, с шага 254 табель,
 * посещаемость, фото — идёт на другом ядре, основной поток только ждёт ответ.
 * Проходы, кадры домофона и интерфейс не стоят, пока собирается документ.
 *
 * Потоки запускаются по требованию и гаснут после `idleMs` без работы. Предел памяти
 * у потока Bun 1.4.2 не соблюдает (`resourceLimits` молча игнорируется), поэтому
 * сторож смотрит RSS процесса, пока идут задачи, и выше потолка останавливает одну:
 * низшего приоритета, начатую последней. Состояние пула — только в памяти.
 */
@Injectable()
export class WorkerPool implements OnModuleDestroy {
  private readonly logger = new Logger(WorkerPool.name);
  private readonly threads = new Set<Thread>();
  private readonly queue: Job[] = [];
  private nextId = 1;
  private nextStart = 1;
  private closed = false;
  private memoryTimer: ReturnType<typeof setInterval> | undefined;
  private memoryQuietUntil = 0;

  constructor(@Inject(WORKER_POOL_SETTINGS) private readonly settings: WorkerPoolSettings) {}

  run<T = unknown>(task: string, payload: unknown, options: WorkerRunOptions): Promise<T> {
    if (this.closed) return Promise.reject(new WorkerPoolClosedError());
    if (options.signal?.aborted) return Promise.reject(new WorkerCanceledError());
    if (!this.canStartNow() && this.queue.length >= this.settings.maxQueued) {
      return Promise.reject(new WorkerPoolBusyError());
    }

    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        id: this.nextId++,
        task,
        payload,
        rank: PRIORITY_RANK[options.priority],
        signal: options.signal,
        resolve: resolve as (value: unknown) => void,
        reject,
        onAbort: undefined,
        started: 0,
        thread: undefined,
        settled: false,
      };
      if (job.signal) {
        job.onAbort = () => this.cancel(job);
        job.signal.addEventListener('abort', job.onAbort, { once: true });
      }
      // Позади всех задач того же приоритета и выше, впереди низших.
      const at = this.queue.findIndex((queued) => queued.rank > job.rank);
      if (at === -1) this.queue.push(job);
      else this.queue.splice(at, 0, job);
      this.dispatch();
    });
  }

  stats(): WorkerPoolStats {
    let busy = 0;
    for (const thread of this.threads) if (thread.job) busy++;
    return { threads: this.threads.size, busy, queued: this.queue.length };
  }

  async onModuleDestroy(): Promise<void> {
    this.closed = true;
    this.stopMemoryWatch();
    for (const job of this.queue.splice(0)) this.settle(job, new WorkerPoolClosedError());
    const stopping: Promise<number>[] = [];
    for (const thread of [...this.threads]) {
      if (thread.job) this.settle(thread.job, new WorkerPoolClosedError());
      stopping.push(this.stopThread(thread));
    }
    await Promise.all(stopping);
  }

  private canStartNow(): boolean {
    if (this.threads.size < this.settings.threads) return true;
    for (const thread of this.threads) if (!thread.job) return true;
    return false;
  }

  private dispatch(): void {
    while (this.queue.length > 0) {
      const thread = this.idleThread() ?? (this.threads.size < this.settings.threads ? this.spawn() : undefined);
      if (!thread) return;
      this.start(thread, this.queue.shift()!);
    }
  }

  private idleThread(): Thread | undefined {
    for (const thread of this.threads) if (!thread.job) return thread;
    return undefined;
  }

  private spawn(): Thread {
    const worker = new Worker(this.settings.entry);
    // Простаивающий поток не держит процесс: выключение сервера не ждёт его.
    worker.unref();
    const thread: Thread = { worker, job: undefined, idleTimer: undefined };
    worker.on('message', (response: WorkerResponse) => this.onResponse(thread, response));
    // Необработанное исключение потока — за ним всегда `exit`; задачу завершает он.
    worker.on('error', (error: unknown) => this.logger.warn(`Worker thread error: ${error instanceof Error ? error.name : typeof error}`));
    worker.on('exit', (code) => this.onExit(thread, code));
    this.threads.add(thread);
    return thread;
  }

  private start(thread: Thread, job: Job): void {
    if (thread.idleTimer) clearTimeout(thread.idleTimer);
    thread.idleTimer = undefined;
    thread.job = job;
    job.thread = thread;
    job.started = this.nextStart++;
    const request: WorkerRequest = { id: job.id, task: job.task, payload: job.payload };
    thread.worker.postMessage(request);
    this.startMemoryWatch();
  }

  private onResponse(thread: Thread, response: WorkerResponse): void {
    const job = thread.job;
    if (!job || job.id !== response.id) return;
    thread.job = undefined;
    job.thread = undefined;
    if (response.ok) this.settle(job, undefined, response.value);
    else this.settle(job, new WorkerTaskError(job.task, response.error.name, response.error.message));
    this.afterJob(thread);
  }

  private onExit(thread: Thread, code: number): void {
    if (!this.threads.delete(thread)) return;
    if (thread.idleTimer) clearTimeout(thread.idleTimer);
    const job = thread.job;
    thread.job = undefined;
    if (job) this.settle(job, new WorkerCrashedError(job.task, code));
    if (!this.closed) this.dispatch();
    this.syncMemoryWatch();
  }

  private afterJob(thread: Thread): void {
    if (this.closed) return;
    this.dispatch();
    if (!thread.job && this.threads.has(thread)) {
      thread.idleTimer = setTimeout(() => {
        if (!thread.job) void this.stopThread(thread);
      }, this.settings.idleMs);
      thread.idleTimer.unref?.();
    }
    this.syncMemoryWatch();
  }

  /** Отмена: ждущая — из очереди; идущая — поток останавливается, следующей задаче — новый. */
  private cancel(job: Job): void {
    if (job.settled) return;
    const at = this.queue.indexOf(job);
    if (at !== -1) {
      this.queue.splice(at, 1);
      this.settle(job, new WorkerCanceledError());
      return;
    }
    this.abortRunning(job, new WorkerCanceledError());
  }

  private abortRunning(job: Job, error: Error): void {
    const thread = job.thread;
    this.settle(job, error);
    if (!thread) return;
    thread.job = undefined;
    job.thread = undefined;
    void this.stopThread(thread);
    if (!this.closed) this.dispatch();
    this.syncMemoryWatch();
  }

  /** Поток уходит из пула сразу: новый для очереди запускается, не дожидаясь `exit` старого. */
  private stopThread(thread: Thread): Promise<number> {
    this.threads.delete(thread);
    if (thread.idleTimer) clearTimeout(thread.idleTimer);
    thread.idleTimer = undefined;
    return thread.worker.terminate();
  }

  private settle(job: Job, error: Error | undefined, value?: unknown): void {
    if (job.settled) return;
    job.settled = true;
    if (job.onAbort) job.signal?.removeEventListener('abort', job.onAbort);
    if (error) job.reject(error);
    else job.resolve(value);
  }

  private startMemoryWatch(): void {
    if (this.memoryTimer) return;
    this.memoryTimer = setInterval(() => this.checkMemory(), this.settings.memorySampleMs);
    this.memoryTimer.unref?.();
  }

  private syncMemoryWatch(): void {
    if (this.stats().busy === 0) this.stopMemoryWatch();
  }

  private stopMemoryWatch(): void {
    if (this.memoryTimer) clearInterval(this.memoryTimer);
    this.memoryTimer = undefined;
  }

  private checkMemory(): void {
    const now = performance.now();
    if (now < this.memoryQuietUntil) return;
    const rss = process.memoryUsage.rss();
    if (rss <= this.settings.memoryCeilingBytes) return;
    let victim: Job | undefined;
    for (const thread of this.threads) {
      const job = thread.job;
      if (!job) continue;
      if (!victim || job.rank > victim.rank || (job.rank === victim.rank && job.started > victim.started)) victim = job;
    }
    if (!victim) return;
    this.memoryQuietUntil = now + MEMORY_COOLDOWN_MS;
    this.logger.warn(`Worker task "${victim.task}" stopped: process RSS ${rss} > ceiling ${this.settings.memoryCeilingBytes}`);
    this.abortRunning(victim, new WorkerMemoryError(rss, this.settings.memoryCeilingBytes));
  }
}
