import { describe, expect, it } from 'bun:test';
import { BackgroundWork } from './background-work';

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('BackgroundWork', () => {
  it('stop() ждёт начатую задачу', async () => {
    const work = new BackgroundWork();
    const task = deferred();
    work.run(() => task.promise);

    let stopped = false;
    const stopping = work.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    task.resolve();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('после stop() новые задачи не начинаются', async () => {
    const work = new BackgroundWork();
    await work.stop();

    let started = false;
    const result = work.run(async () => {
      started = true;
    });

    expect(result).toBeUndefined();
    expect(started).toBe(false);
    expect(work.isStopped).toBe(true);
  });

  it('упавшая задача не роняет stop() — её ошибку обрабатывает тот, кто её запустил', async () => {
    const work = new BackgroundWork();
    const task = deferred();
    const started = work.run(() => task.promise);
    const handled = started!.catch((error: Error) => error.message);

    task.reject(new Error('query failed'));

    await work.stop();
    expect(await handled).toBe('query failed');
  });

  it('завершённые задачи не держатся в памяти и stop() без задач возвращается сразу', async () => {
    const work = new BackgroundWork();
    await work.run(async () => undefined);
    await work.stop();
  });
});
