/**
 * Background work of one service that shutdown has to wait for.
 *
 * Clearing a timer in `onModuleDestroy` is not enough: a batch the timer has
 * already started keeps running, and Prisma silently reconnects after
 * `$disconnect`, so its next query goes out after `app.close()` resolved. In
 * production that is a query cut off by systemd mid-write; in e2e runs it was
 * `deadlock detected` — the test dropped its schema while the outbox dispatcher
 * was still reading `events` in it.
 *
 * Usage: start every background task through `run()`, call `stop()` from
 * `onModuleDestroy`. Nest destroys modules in reverse init order and global
 * DatabaseModule last (prisma-shutdown.spec.ts), so the database is still open
 * while `stop()` waits.
 */
export class BackgroundWork {
  private stopped = false;
  private readonly running = new Set<Promise<unknown>>();

  get isStopped(): boolean {
    return this.stopped;
  }

  /**
   * Starts a task unless shutdown has begun. Returns its promise, or
   * `undefined` when refused — the caller must not assume the work happened.
   */
  run<T>(task: () => Promise<T>): Promise<T> | undefined {
    if (this.stopped) return undefined;
    const promise = task();
    this.running.add(promise);
    const forget = (): void => {
      this.running.delete(promise);
    };
    promise.then(forget, forget);
    return promise;
  }

  /** Refuses new tasks and waits for the started ones. Their failures are the callers' concern. */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.running]);
  }
}
