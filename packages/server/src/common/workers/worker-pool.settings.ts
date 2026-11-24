import { availableParallelism } from 'node:os';
import type { MemoryProfile } from '../memory-profile/memory-profile';

export interface WorkerPoolSettings {
  /** Файл входа потока: `serveTasks` с таблицей задач. */
  readonly entry: URL;
  readonly threads: number;
  /** Ждущих задач не больше; сверх — `WorkerPoolBusyError`. */
  readonly maxQueued: number;
  /** Сколько поток без работы живёт, прежде чем погаснуть. */
  readonly idleMs: number;
  /** Потолок RSS процесса, выше которого сторож останавливает задачу. */
  readonly memoryCeilingBytes: number;
  readonly memorySampleMs: number;
}

/** Токен DI настроек — тест подменяет вход потока, размер и потолок. */
export const WORKER_POOL_SETTINGS = 'WORKER_POOL_SETTINGS';

/** Вход потока сервера — таблица задач `src/workers/tasks.ts`. */
export const BACKGROUND_WORKER_ENTRY = new URL('../../workers/background.worker.ts', import.meta.url);

/**
 * Потоков — по профилю памяти, но одно ядро всегда остаётся основному потоку
 * (ADR-0050, п. 2): на одноядерной машине — один поток, делящий ядро.
 */
export function workerThreadsFor(profile: MemoryProfile, cores: number): number {
  return Math.min(profile.workerThreads, Math.max(1, cores - 1));
}

export function workerPoolSettingsFor(profile: MemoryProfile, cores: number = availableParallelism()): WorkerPoolSettings {
  return {
    entry: BACKGROUND_WORKER_ENTRY,
    threads: workerThreadsFor(profile, cores),
    maxQueued: 8,
    idleMs: 60_000,
    memoryCeilingBytes: profile.workerMemoryCeilingMb * 1024 * 1024,
    memorySampleMs: 100,
  };
}
