/**
 * Время очереди доставки (шаг 162): тесты подставляют виртуальные часы
 * (`testing/virtual-clock.ts`) и не ждут настоящих секунд отсрочек и темпа.
 */
export interface OutboxClock {
  /** Миллисекунды эпохи. */
  now(): number;
  /** Пауза; отмена `signal` завершает её досрочно (без ошибки). */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** DI-токен часов очереди и транспортов. */
export const OUTBOX_CLOCK = Symbol('OUTBOX_CLOCK');

export const systemOutboxClock: OutboxClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const done = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, ms));
      signal?.addEventListener('abort', done);
    }),
};
