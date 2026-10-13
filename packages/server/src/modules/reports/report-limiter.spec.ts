import { describe, expect, it } from 'bun:test';
import { AppException } from '@reflex/shared';
import { expectRejects } from '../../testing/expect-rejects';
import { ReportLimiter } from './report-limiter';

/** Задача, которую тест завершает сам. */
function deferred(): { task: () => Promise<string>; started: () => boolean; finish: (value: string) => void } {
  let resolve!: (value: string) => void;
  let started = false;
  const promise = new Promise<string>((r) => (resolve = r));
  return {
    task: () => {
      started = true;
      return promise;
    },
    started: () => started,
    finish: (value) => resolve(value),
  };
}

describe('ReportLimiter — один отчёт, очередь из двух (ADR-0029, п. 5)', () => {
  it('второй ждёт, четвёртый получает reports.busy', async () => {
    const limiter = new ReportLimiter();
    const [first, second, third] = [deferred(), deferred(), deferred()];

    const running = limiter.run(first.task);
    const waitingSecond = limiter.run(second.task);
    const waitingThird = limiter.run(third.task);
    await Promise.resolve();

    expect(first.started()).toBe(true);
    expect(second.started()).toBe(false);
    expect(third.started()).toBe(false);

    const error = await expectRejects(() => limiter.run(async () => 'fourth'));
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe('reports.busy');
    expect((error as AppException).status).toBe(503);

    // Освободилось — следующий по очереди, без потерь.
    first.finish('first');
    expect(await running).toBe('first');
    await Promise.resolve();
    expect(second.started()).toBe(true);
    expect(third.started()).toBe(false);

    second.finish('second');
    third.finish('third');
    expect(await waitingSecond).toBe('second');
    expect(await waitingThird).toBe('third');
    expect(await limiter.run(async () => 'after')).toBe('after');
  });

  it('упавший отчёт освобождает место', async () => {
    const limiter = new ReportLimiter();
    await expectRejects(() =>
      limiter.run(async () => {
        throw new Error('boom');
      }),
    );
    expect(await limiter.run(async () => 'ok')).toBe('ok');
  });
});
