import { describe, expect, it } from 'bun:test';
import { DeviceSemaphores, Semaphore } from './semaphore';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Semaphore', () => {
  it('выдаёт не больше limit разрешений одновременно', async () => {
    const semaphore = new Semaphore(2);
    let running = 0;
    let peak = 0;
    const gates: Array<() => void> = [];

    const tasks = Array.from({ length: 5 }, () =>
      semaphore.use(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise<void>((resolve) => gates.push(resolve));
        running--;
      }),
    );

    for (let i = 0; i < 5; i++) {
      await settle();
      gates.shift()?.();
    }
    await Promise.all(tasks);
    expect(peak).toBe(2);
    expect(semaphore.available).toBe(2);
  });

  it('ждущие получают разрешение по очереди прихода', async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    const order: number[] = [];
    const waiters = [1, 2, 3].map((n) =>
      semaphore.acquire().then((next) => {
        order.push(n);
        next();
      }),
    );

    release();
    await Promise.all(waiters);
    expect(order).toEqual([1, 2, 3]);
  });

  it('разрешение возвращается, даже если задача упала', async () => {
    const semaphore = new Semaphore(1);
    const failed = await semaphore
      .use(async () => {
        throw new Error('boom');
      })
      .catch((e: Error) => e.message);

    expect(failed).toBe('boom');
    expect(semaphore.available).toBe(1);
  });

  it('повторный release не создаёт лишнего разрешения', async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    release();
    release();
    expect(semaphore.available).toBe(1);
  });

  it('отменённое ожидание уходит из очереди и не занимает разрешение', async () => {
    const semaphore = new Semaphore(1);
    const release = await semaphore.acquire();
    const abort = new AbortController();
    const waiting = semaphore.acquire(abort.signal);
    expect(semaphore.waiting).toBe(1);

    abort.abort(new Error('shutdown'));
    const rejection = await waiting.catch((e: Error) => e.message);
    expect(rejection).toBe('shutdown');
    expect(semaphore.waiting).toBe(0);

    release();
    expect(semaphore.available).toBe(1);
  });

  it('лимиты Pi по умолчанию — из плана', () => {
    const semaphores = new DeviceSemaphores();
    expect(semaphores.database.limit).toBe(4);
    expect(semaphores.reconcile.limit).toBe(2);
    expect(semaphores.image.limit).toBe(1);
    expect(semaphores.photoUploads.limit).toBe(4);
  });
});
