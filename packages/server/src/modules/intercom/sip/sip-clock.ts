/** Часы и таймеры станции. Тесты подставляют ручные: время само не идёт. */

export interface SipTimer {
  cancel(): void;
}

export interface SipClock {
  now(): number;
  delay(ms: number, fn: () => void): SipTimer;
}

export const systemSipClock: SipClock = {
  now: () => Date.now(),
  delay(ms, fn) {
    const timer = setTimeout(fn, ms);
    return { cancel: () => clearTimeout(timer) };
  },
};

interface ManualTimer {
  at: number;
  fn: () => void;
  cancelled: boolean;
}

export class ManualSipClock implements SipClock {
  nowMs = 0;
  private readonly timers: ManualTimer[] = [];

  now(): number {
    return this.nowMs;
  }

  delay(ms: number, fn: () => void): SipTimer {
    const timer: ManualTimer = { at: this.nowMs + ms, fn, cancelled: false };
    this.timers.push(timer);
    return { cancel: () => { timer.cancelled = true; } };
  }

  /** Сдвинуть время и выполнить таймеры, чей срок попал в промежуток, по порядку. */
  advance(ms: number): void {
    const end = this.nowMs + ms;
    for (;;) {
      let next: ManualTimer | null = null;
      for (const timer of this.timers) {
        if (timer.cancelled || timer.at > end) continue;
        if (!next || timer.at < next.at) next = timer;
      }
      if (!next) break;
      this.nowMs = next.at;
      next.cancelled = true;
      next.fn();
    }
    this.nowMs = end;
  }
}
