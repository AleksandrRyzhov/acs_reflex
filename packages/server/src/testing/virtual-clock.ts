import type { OutboxClock } from '../modules/notifications/delivery/outbox-clock';

interface Timer {
  at: number;
  resolve: () => void;
}

/**
 * Виртуальные часы очереди доставки (шаг 162): время идёт только по
 * `advance`, паузы завершаются, когда время до них дошло. Тесты отсрочек и
 * темпа не ждут настоящих секунд.
 */
export class VirtualClock implements OutboxClock {
  private time: number;
  private timers: Timer[] = [];

  constructor(start = Date.UTC(2026, 9, 13, 6, 0, 0)) {
    this.time = start;
  }

  now(): number {
    return this.time;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const timer: Timer = {
        at: this.time + Math.max(0, ms),
        resolve: () => {
          signal?.removeEventListener('abort', cancel);
          resolve();
        },
      };
      const cancel = (): void => {
        this.timers = this.timers.filter((other) => other !== timer);
        resolve();
      };
      signal?.addEventListener('abort', cancel);
      this.timers.push(timer);
    });
  }

  /** Двигает время на `ms`, будя паузы по порядку и давая проснувшимся доработать. */
  async advance(ms: number): Promise<void> {
    const target = this.time + ms;
    await settle();
    for (;;) {
      const next = this.timers.filter((timer) => timer.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.time = Math.max(this.time, next.at);
      const due = this.timers.filter((timer) => timer.at <= this.time);
      this.timers = this.timers.filter((timer) => timer.at > this.time);
      for (const timer of due) timer.resolve();
      await settle();
    }
    this.time = target;
    await settle();
  }

  /** Сколько пауз ждут. */
  get pending(): number {
    return this.timers.length;
  }
}

/** Даёт отработать цепочкам промисов: несколько оборотов цикла событий. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}
