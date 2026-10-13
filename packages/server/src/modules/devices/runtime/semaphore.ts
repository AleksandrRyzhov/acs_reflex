import { DEFAULT_DEVICE_RUNTIME_LIMITS, type DeviceRuntimeLimits } from './device-runtime.constants';

type Waiter = {
  grant: () => void;
  reject: (reason: unknown) => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
};

/**
 * Counting semaphore with a FIFO line: whoever waited longest gets the next
 * permit, so a steady stream of short holders does not starve a long waiter.
 */
export class Semaphore {
  private inUse = 0;
  private readonly waiters: Waiter[] = [];

  constructor(readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error(`Semaphore limit must be a positive integer, got ${limit}`);
  }

  get available(): number {
    return this.limit - this.inUse;
  }

  get waiting(): number {
    return this.waiters.length;
  }

  /**
   * Resolves with a release function once a permit is free. An aborted
   * `signal` leaves the line and rejects with the signal's reason; a permit
   * already granted is not taken back — the holder releases it.
   */
  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.inUse < this.limit && this.waiters.length === 0) {
      this.inUse++;
      return Promise.resolve(this.releaser());
    }

    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        grant: () => resolve(this.releaser()),
        reject,
        signal,
        onAbort: undefined,
      };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(signal.reason);
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  /** Runs `task` under a permit and releases it however the task ends. */
  async use<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await task();
    } finally {
      release();
    }
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      // A double release would hand out a permit that does not exist.
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // The permit passes straight to the next waiter: inUse stays the same.
        if (next.onAbort) next.signal?.removeEventListener('abort', next.onAbort);
        next.grant();
      } else {
        this.inUse--;
      }
    };
  }
}

/**
 * The Pi-wide limits of device work (plan, «Архитектура», «Семафоры»): one
 * set for the whole process, shared by all devices. Nothing takes them yet —
 * event intake, sync and face derivation (steps 100, 112, 114) do.
 */
export class DeviceSemaphores {
  readonly database: Semaphore;
  readonly reconcile: Semaphore;
  readonly image: Semaphore;
  readonly photoUploads: Semaphore;

  constructor(limits: DeviceRuntimeLimits = DEFAULT_DEVICE_RUNTIME_LIMITS) {
    this.database = new Semaphore(limits.database);
    this.reconcile = new Semaphore(limits.reconcile);
    this.image = new Semaphore(limits.image);
    this.photoUploads = new Semaphore(limits.photoUploads);
  }
}
