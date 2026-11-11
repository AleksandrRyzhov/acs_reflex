import { describe, expect, it } from 'bun:test';
import { BackgroundWork } from './background-work';
import { CoalescedTask } from './coalesced-task';

describe('CoalescedTask', () => {
  it('вызовы во время прохода склеиваются в один следующий проход', async () => {
    const work = new BackgroundWork();
    let passes = 0;
    let release: (() => void) | undefined;
    const task = new CoalescedTask(work, async () => {
      passes += 1;
      if (passes === 1) await new Promise<void>((resolve) => (release = resolve));
    });

    const first = task.trigger();
    const second = task.trigger();
    const third = task.trigger();
    expect(task.busy).toBe(true);
    release?.();
    await Promise.all([first, second, third]);

    expect(passes).toBe(2);
    expect(task.busy).toBe(false);
  });

  it('после остановки работы проходов нет', async () => {
    const work = new BackgroundWork();
    let passes = 0;
    const task = new CoalescedTask(work, async () => {
      passes += 1;
    });
    await work.stop();

    await task.trigger();
    expect(passes).toBe(0);
  });
});
