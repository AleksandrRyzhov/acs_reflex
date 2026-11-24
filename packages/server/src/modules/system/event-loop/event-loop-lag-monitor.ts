import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { EventLoopLag } from '@reflex/shared';
import { monitorEventLoopDelay } from 'node:perf_hooks';

export interface EventLoopLagSettings {
  /** Период замера гистограммы, мс. */
  readonly resolutionMs: number;
  /** Длина окна: раз в окно снимаются p99 и максимум, гистограмма сбрасывается. */
  readonly windowMs: number;
  /** Сколько последних окон в показателе. */
  readonly windows: number;
}

/** Окна по 10 с, последние 6 — показатель за минуту (шаг 252). */
export const DEFAULT_EVENT_LOOP_LAG_SETTINGS: EventLoopLagSettings = { resolutionMs: 20, windowMs: 10_000, windows: 6 };

/** Токен DI настроек — тест подменяет, чтобы не ждать 10 секунд. */
export const EVENT_LOOP_LAG_SETTINGS = 'EVENT_LOOP_LAG_SETTINGS';

interface Window {
  readonly p99Ms: number;
  readonly maxMs: number;
}

/**
 * Задержка цикла событий процесса (шаг 252): насколько таймеры срабатывают позже
 * срока. В Bun гистограмма пишет именно запаздывание сверх периода: в покое ≈ 1 мс,
 * цикл занят 300 мс — ≈ 295 мс.
 *
 * Работает всегда, с запуска, а не только пока открыт мониторинг: health и прогон
 * на плате должны видеть задержку без зрителя. Всё в памяти, в БД ничего не пишется;
 * гистограмма встроенная, стоит один таймер раз в `resolutionMs`.
 *
 * В Bun 1.4.2 все экземпляры `monitorEventLoopDelay` делят одно состояние: `reset()`
 * одного обнуляет другой. Поэтому монитор в процессе один, и замеры (load-спеки) читают
 * его, а не заводят свою гистограмму.
 */
@Injectable()
export class EventLoopLagMonitor implements OnModuleInit, OnModuleDestroy {
  private histogram: ReturnType<typeof monitorEventLoopDelay> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly recent: Window[] = [];

  constructor(@Inject(EVENT_LOOP_LAG_SETTINGS) private readonly settings: EventLoopLagSettings) {}

  onModuleInit(): void {
    this.histogram = monitorEventLoopDelay({ resolution: this.settings.resolutionMs });
    this.histogram.enable();
    this.timer = setInterval(() => this.closeWindow(), this.settings.windowMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.histogram?.disable();
    this.histogram = null;
  }

  /** Показатель за последние окна; ни одно ещё не прошло — `null`. */
  current(): EventLoopLag | null {
    if (this.recent.length === 0) return null;
    let p99Ms = 0;
    let maxMs = 0;
    for (const window of this.recent) {
      p99Ms = Math.max(p99Ms, window.p99Ms);
      maxMs = Math.max(maxMs, window.maxMs);
    }
    return { p99Ms, maxMs, windowSeconds: Math.round((this.recent.length * this.settings.windowMs) / 1000) };
  }

  private closeWindow(): void {
    const histogram = this.histogram;
    if (histogram === null) return;
    // Окно без единого замера (таймер гистограммы не успел сработать) ничего не говорит.
    if (histogram.count > 0) {
      // Процентиль гистограммы — граница её «ведра» и бывает чуть больше максимума.
      const maxMs = toMs(histogram.max);
      this.recent.push({ p99Ms: Math.min(toMs(histogram.percentile(99)), maxMs), maxMs });
      if (this.recent.length > this.settings.windows) this.recent.shift();
    }
    histogram.reset();
  }
}

/** Наносекунды гистограммы → мс с одним знаком. */
function toMs(nanoseconds: number): number {
  return Math.round(nanoseconds / 100_000) / 10;
}
