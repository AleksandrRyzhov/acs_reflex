import type { LoggerService } from '@nestjs/common';

/** How often one kind of repeated line may reach the log. */
export const DEFAULT_LOG_THROTTLE_MS = 10 * 60_000;

/**
 * Log lines that can repeat — per round, per tick, per photo — with a rate
 * limit (stage2 plan, «Эксплуатация», «Логи»: «повторяющиеся — с
 * ограничением частоты»). The first line of a key goes out at once; the
 * same key within `intervalMs` is counted, not written, and the next line
 * that goes out says how many were held back. On the Pi a line per photo of
 * a restore without the photo folder would be thousands of lines every
 * safety round — journald writes them to the SD card.
 *
 * Keys are the caller's: a kind of failure (`missingPhoto`), or a kind and a
 * device. Never anything unbounded (a person, a photo): the map would grow
 * with them.
 *
 * For lines that are state changes (online / offline, «recovered») this is
 * not needed: those already log once per change.
 */
export class ThrottledLog {
  private readonly seen = new Map<string, { at: number; held: number }>();

  constructor(
    private readonly logger: Pick<LoggerService, 'warn' | 'error'>,
    private readonly intervalMs: number = DEFAULT_LOG_THROTTLE_MS,
    private readonly now: () => number = Date.now,
  ) {}

  warn(key: string, message: string): void {
    const suffix = this.pass(key);
    if (suffix !== null) this.logger.warn(message + suffix);
  }

  error(key: string, message: string, stack?: string): void {
    const suffix = this.pass(key);
    if (suffix !== null) this.logger.error(message + suffix, stack);
  }

  /** `null` — held back; otherwise what to add to the line. */
  private pass(key: string): string | null {
    const now = this.now();
    const last = this.seen.get(key);
    if (last && now - last.at < this.intervalMs) {
      last.held += 1;
      return null;
    }
    this.seen.set(key, { at: now, held: 0 });
    if (!last || last.held === 0) return '';
    const minutes = Math.max(1, Math.round((now - last.at) / 60_000));
    return ` (${last.held} more like this in the last ${minutes} min not logged)`;
  }
}
