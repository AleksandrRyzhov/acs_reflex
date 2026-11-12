import { afterEach, describe, expect, it } from 'bun:test';
import { expectRejects } from '../../testing/expect-rejects';
import {
  WorkerCanceledError,
  WorkerCrashedError,
  WorkerMemoryError,
  WorkerPoolBusyError,
  WorkerPoolClosedError,
  WorkerTaskError,
} from './worker-errors';
import { WorkerPool } from './worker-pool';
import type { WorkerPoolSettings } from './worker-pool.settings';

const TEST_ENTRY = new URL('../../testing/test.worker.ts', import.meta.url);

const pools: WorkerPool[] = [];

function pool(overrides: Partial<WorkerPoolSettings> = {}): WorkerPool {
  const created = new WorkerPool({
    entry: TEST_ENTRY,
    threads: 1,
    maxQueued: 8,
    idleMs: 60_000,
    memoryCeilingBytes: Number.MAX_SAFE_INTEGER,
    memorySampleMs: 20,
    ...overrides,
  });
  pools.push(created);
  return created;
}

/** Ожидаемая ошибка нужного класса — через  (CLAUDE.md, «Тесты»). */
async function rejectsWith<E extends Error>(run: () => unknown, type: new (...args: never[]) => E): Promise<E> {
  const error = await expectRejects(run);
  expect(error).toBeInstanceOf(type);
  return error as E;
}

const interactive = { priority: 'interactive' } as const;

async function until(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Condition was not met in time');
    await Bun.sleep(10);
  }
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((created) => created.onModuleDestroy()));
});

describe('WorkerPool (ADR-0050)', () => {
  it('задача выполняется в потоке и возвращает результат', async () => {
    expect(await pool().run<unknown>('echo', { text: 'Иванов', n: 3 }, interactive)).toEqual({ text: 'Иванов', n: 3 });
  });

  it('буфер возвращается передачей', async () => {
    const bytes = await pool().run<Uint8Array>('bytes', { length: 1_000_000 }, interactive);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.byteLength).toBe(1_000_000);
    expect(bytes[252]).toBe(1);
  });

  it('потоков не больше threads, остальное ждёт', async () => {
    const workers = pool({ threads: 2 });
    const runs = [0, 1, 2, 3].map(() => workers.run<unknown>('sleep', { ms: 200 }, interactive));
    await until(() => workers.stats().busy > 0);
    expect(workers.stats()).toEqual({ threads: 2, busy: 2, queued: 2 });
    await Promise.all(runs);
    expect(workers.stats()).toEqual({ threads: 2, busy: 0, queued: 0 });
  });

  it('urgent и interactive обгоняют background', async () => {
    const workers = pool();
    const finished: string[] = [];
    const track = (name: string, run: Promise<unknown>) => run.then(() => finished.push(name));
    const first = track('first', workers.run<unknown>('sleep', { ms: 200 }, { priority: 'background' }));
    const queued = [
      track('background', workers.run<unknown>('echo', 1, { priority: 'background' })),
      track('interactive', workers.run<unknown>('echo', 2, { priority: 'interactive' })),
      track('urgent', workers.run<unknown>('echo', 3, { priority: 'urgent' })),
      track('interactive-2', workers.run<unknown>('echo', 4, { priority: 'interactive' })),
    ];
    await Promise.all([first, ...queued]);
    expect(finished).toEqual(['first', 'urgent', 'interactive', 'interactive-2', 'background']);
  });

  it('сверх maxQueued — WorkerPoolBusyError', async () => {
    const workers = pool({ maxQueued: 2 });
    const runs = [0, 1, 2].map(() => workers.run<unknown>('sleep', { ms: 100 }, interactive));
    await rejectsWith(() => workers.run<unknown>('echo', 1, interactive), WorkerPoolBusyError);
    await Promise.all(runs);
  });

  it('отмена ждущей задачи снимает её из очереди', async () => {
    const workers = pool();
    const busy = workers.run<unknown>('sleep', { ms: 200 }, interactive);
    const abort = new AbortController();
    const waiting = workers.run<unknown>('echo', 'never', { priority: 'interactive', signal: abort.signal });
    expect(workers.stats().queued).toBe(1);
    abort.abort();
    await rejectsWith(() => waiting, WorkerCanceledError);
    expect(workers.stats().queued).toBe(0);
    await busy;
  });

  it('уже отменённый сигнал — задача не ставится', async () => {
    const workers = pool();
    await rejectsWith(() => workers.run<unknown>('echo', 1, { priority: 'interactive', signal: AbortSignal.abort() }), WorkerCanceledError);
    expect(workers.stats()).toEqual({ threads: 0, busy: 0, queued: 0 });
  });

  it('отмена идущей задачи останавливает поток, следующая задача выполняется', async () => {
    const workers = pool();
    const abort = new AbortController();
    const long = workers.run<unknown>('sleep', { ms: 10_000 }, { priority: 'interactive', signal: abort.signal });
    await until(() => workers.stats().busy === 1);
    const started = performance.now();
    abort.abort();
    await rejectsWith(() => long, WorkerCanceledError);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(await workers.run<unknown>('echo', 'next', interactive)).toBe('next');
  });

  it('выше потолка памяти задача останавливается, сервер жив', async () => {
    const workers = pool({ memoryCeilingBytes: process.memoryUsage.rss() + 100 * 1024 * 1024 });
    const error = await rejectsWith(() => workers.run<unknown>('allocate', null, interactive), WorkerMemoryError);
    expect(error.ceilingBytes).toBeGreaterThan(0);
    Bun.gc(true);
    // Новый поток — пул с прежним потолком снова принимает работу.
    expect(await workers.run<unknown>('echo', 'alive', interactive)).toBe('alive');
  });

  it('по памяти останавливается низший приоритет', async () => {
    const workers = pool({ threads: 2, memoryCeilingBytes: process.memoryUsage.rss() + 150 * 1024 * 1024 });
    const screen = workers.run<unknown>('sleep', { ms: 1500 }, interactive);
    const scheduled = workers.run<unknown>('allocate', null, { priority: 'background' });
    await rejectsWith(() => scheduled, WorkerMemoryError);
    expect(await screen).toBe(1500);
  });

  it('исключение задачи — WorkerTaskError, поток жив', async () => {
    const workers = pool();
    const error = await rejectsWith(() => workers.run<unknown>('throw', null, interactive), WorkerTaskError);
    expect(error.remoteName).toBe('RangeError');
    expect(workers.stats().threads).toBe(1);
    expect(await workers.run<unknown>('echo', 'same thread', interactive)).toBe('same thread');
    expect(workers.stats().threads).toBe(1);
  });

  it('незнакомая задача — WorkerTaskError', async () => {
    await rejectsWith(() => pool().run<unknown>('missing', null, interactive), WorkerTaskError);
  });

  it('поток умер сам — WorkerCrashedError, следующий поток новый', async () => {
    const workers = pool();
    const error = await rejectsWith(() => workers.run<unknown>('exit', null, interactive), WorkerCrashedError);
    expect(error.exitCode).toBe(3);
    expect(await workers.run<unknown>('echo', 'new thread', interactive)).toBe('new thread');
  });

  it('без работы поток гаснет через idleMs', async () => {
    const workers = pool({ idleMs: 50 });
    await workers.run<unknown>('echo', 1, interactive);
    expect(workers.stats().threads).toBe(1);
    await until(() => workers.stats().threads === 0);
  });

  it('остановка модуля завершает ждущие и идущие задачи', async () => {
    const workers = pool();
    const running = workers.run<unknown>('sleep', { ms: 10_000 }, interactive);
    const waiting = workers.run<unknown>('echo', 1, interactive);
    await until(() => workers.stats().busy === 1);
    const closing = workers.onModuleDestroy();
    await Promise.all([
      rejectsWith(() => running, WorkerPoolClosedError),
      rejectsWith(() => waiting, WorkerPoolClosedError),
      closing,
    ]);
    await rejectsWith(() => workers.run<unknown>('echo', 1, interactive), WorkerPoolClosedError);
    expect(workers.stats().threads).toBe(0);
  });

  it('основной поток не ждёт задачу', async () => {
    const workers = pool();
    await workers.run<unknown>('echo', 'warm', interactive);
    const busy = workers.run<unknown>('sleep', { ms: 300 }, interactive);
    let worstLate = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      worstLate = Math.max(worstLate, now - last - 10);
      last = now;
    }, 10);
    await busy;
    clearInterval(timer);
    expect(worstLate).toBeLessThan(50);
  });
});
