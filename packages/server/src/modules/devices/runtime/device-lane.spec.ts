import { describe, expect, it } from 'bun:test';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { IsapiError } from '../isapi/isapi-errors';
import { DeviceLane, type LanePriority, type LaneSlot } from './device-lane';

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Lets queued microtasks (task completion → pump) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeLane(options: { agingStepMs?: number; now?: () => number; work?: BackgroundWork } = {}) {
  return new DeviceLane('device-1', {
    agingStepMs: options.agingStepMs ?? 15_000,
    now: options.now,
    runner: options.work ? (task) => options.work!.run(task) : undefined,
  });
}

/** Queues a task that records its start and waits to be released. */
function hold(lane: DeviceLane, priority: LanePriority, log: string[], name: string = priority) {
  const gate = deferred();
  let slot: LaneSlot | undefined;
  const done = lane.run(priority, async (context) => {
    slot = context.slot;
    log.push(name);
    await gate.promise;
    return name;
  });
  return { done, release: () => gate.resolve(), slot: () => slot };
}

describe('DeviceLane', () => {
  it('в полёте один запрос: следующий начинается только после завершения текущего', async () => {
    const lane = makeLane();
    const log: string[] = [];
    const first = hold(lane, 'apply', log, 'first');
    const second = hold(lane, 'apply', log, 'second');
    await settle();
    expect(log).toEqual(['first']);

    first.release();
    expect(await first.done).toBe('first');
    await settle();
    expect(log).toEqual(['first', 'second']);
    second.release();
    await second.done;
    expect(lane.idle).toBe(true);
  });

  it('из ожидающих первым идёт более приоритетный класс, внутри класса — по порядку', async () => {
    const lane = makeLane();
    const log: string[] = [];
    const blocker = hold(lane, 'bulk', log, 'blocker');
    const tasks = [
      hold(lane, 'bulk', log, 'bulk'),
      hold(lane, 'apply', log, 'apply-1'),
      hold(lane, 'settings', log, 'settings'),
      hold(lane, 'events', log, 'events'),
      hold(lane, 'apply', log, 'apply-2'),
      hold(lane, 'revoke', log, 'revoke'),
    ];
    await settle();

    // All released at once: the order is decided each time the slot frees up.
    for (const task of tasks) task.release();
    blocker.release();
    await Promise.all(tasks.map((task) => task.done));
    expect(log).toEqual(['blocker', 'revoke', 'events', 'settings', 'apply-1', 'apply-2', 'bulk']);
  });

  it('старение: долго ждущая задача обгоняет более свежую задачу старшего класса', async () => {
    let now = 0;
    const lane = makeLane({ agingStepMs: 1_000, now: () => now });
    const log: string[] = [];
    const blocker = hold(lane, 'settings', log, 'blocker');
    const old = hold(lane, 'bulk', log, 'old-bulk');
    now = 3_000; // bulk (5) aged three steps → 2, better than settings (3)
    const fresh = hold(lane, 'settings', log, 'fresh-settings');
    await settle();

    blocker.release();
    await settle();
    old.release();
    fresh.release();
    await Promise.all([old.done, fresh.done]);
    expect(log).toEqual(['blocker', 'old-bulk', 'fresh-settings']);
  });

  it('старение не поднимает задачу выше отзыва доступа и двери', async () => {
    let now = 0;
    const lane = makeLane({ agingStepMs: 1_000, now: () => now });
    const log: string[] = [];
    const blocker = hold(lane, 'apply', log, 'blocker');
    const ancient = hold(lane, 'bulk', log, 'ancient-bulk');
    now = 1_000_000;
    const revoke = hold(lane, 'revoke', log, 'revoke');
    await settle();

    blocker.release();
    await settle();
    revoke.release();
    await settle();
    ancient.release();
    await Promise.all([revoke.done, ancient.done]);
    expect(log).toEqual(['blocker', 'revoke', 'ancient-bulk']);
  });

  it('дверь идёт в резервный слот, пока основной занят долгой задачей', async () => {
    const lane = makeLane();
    const log: string[] = [];
    const capture = hold(lane, 'bulk', log, 'capture');
    const apply = hold(lane, 'apply', log, 'apply');
    const door = hold(lane, 'door', log, 'door');
    await settle();

    expect(log).toEqual(['capture', 'door']);
    expect(capture.slot()).toBe('main');
    expect(door.slot()).toBe('reserved');
    door.release();
    expect(await door.done).toBe('door');

    // The reserved slot is the door's only: other classes keep waiting for main.
    await settle();
    expect(log).toEqual(['capture', 'door']);
    capture.release();
    await settle();
    expect(log).toEqual(['capture', 'door', 'apply']);
    apply.release();
    await apply.done;
  });

  it('при свободном основном слоте дверь идёт в основной', async () => {
    const lane = makeLane();
    const log: string[] = [];
    const door = hold(lane, 'door', log);
    await settle();
    expect(door.slot()).toBe('main');
    door.release();
    await door.done;
  });

  it('упавшая задача отдаёт ошибку своему вызывающему, очередь идёт дальше', async () => {
    const lane = makeLane();
    const failed = lane.run('apply', async () => {
      throw new Error('boom');
    });
    const next = lane.run('apply', async () => 'next');

    const error = await failed.catch((e: Error) => e.message);
    expect(error).toBe('boom');
    expect(await next).toBe('next');
  });

  it('close() обрывает задачу в полёте сигналом и отклоняет ожидающие', async () => {
    const lane = makeLane();
    let aborted = false;
    const running = lane.run('apply', ({ signal }) => {
      return new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve('aborted');
        });
      });
    });
    const queued = lane.run('bulk', async () => 'never');
    await settle();

    lane.close();
    expect(aborted).toBe(true);
    expect(await running).toBe('aborted');
    const rejection = await queued.catch((e: unknown) => e);
    expect(rejection).toBeInstanceOf(IsapiError);
    expect((rejection as IsapiError).kind).toBe('aborted');

    const late = await lane.run('door', async () => 'late').catch((e: unknown) => e);
    expect((late as IsapiError).kind).toBe('aborted');
  });

  it('свой сигнал снимает ждущую задачу с очереди: она не начнётся, следующая идёт', async () => {
    const lane = makeLane();
    const log: string[] = [];
    const blocker = hold(lane, 'apply', log, 'blocker');
    const cancel = new AbortController();
    let started = false;
    const withdrawn = lane.run(
      'settings',
      async () => {
        started = true;
      },
      { signal: cancel.signal },
    );
    const next = hold(lane, 'bulk', log, 'next');
    await settle();
    expect(lane.queued).toBe(2);

    cancel.abort();
    const rejection = await withdrawn.catch((e: unknown) => e);
    expect(rejection).toBeInstanceOf(IsapiError);
    expect((rejection as IsapiError).kind).toBe('aborted');
    expect(lane.queued).toBe(1);

    blocker.release();
    await blocker.done;
    await settle();
    expect(log).toEqual(['blocker', 'next']);
    expect(started).toBe(false);
    next.release();
    await next.done;
    expect(lane.idle).toBe(true);
  });

  it('свой сигнал прерывает идущую задачу: её signal срабатывает, очередь освобождается', async () => {
    const lane = makeLane();
    const cancel = new AbortController();
    const running = lane.run(
      'settings',
      ({ signal }) =>
        new Promise<string>((resolve) => {
          signal.addEventListener('abort', () => resolve('aborted'));
        }),
      { signal: cancel.signal },
    );
    await settle();
    cancel.abort();
    expect(await running).toBe('aborted');
    expect(lane.idle).toBe(true);
    // Уже отменённый сигнал — в очередь не встаёт.
    const late = await lane.run('settings', async () => 'late', { signal: cancel.signal }).catch((e: unknown) => e);
    expect((late as IsapiError).kind).toBe('aborted');
  });

  it('после остановки BackgroundWork ожидающая задача не начинается', async () => {
    const work = new BackgroundWork();
    const lane = makeLane({ work });
    const log: string[] = [];
    const running = hold(lane, 'apply', log, 'running');
    let started = false;
    const queued = lane.run('apply', async () => {
      started = true;
    });
    await settle();

    const stopping = work.stop();
    running.release();
    await running.done;
    await stopping;

    const rejection = await queued.catch((e: unknown) => e);
    expect((rejection as IsapiError).kind).toBe('aborted');
    expect(started).toBe(false);
  });
});
