/**
 * Ограничение частоты фиксированным окном (шаг 143): не больше `limit`
 * запросов с ключа (IP) за окно `windowMs`; окно начинается с первого запроса.
 *
 * Только память: сервер один, процесс один; после перезапуска счёт с нуля —
 * для публичной проверки документов этого достаточно (ADR-0030, п. 7), а в БД
 * на каждый запрос не пишется (SD-карта). Устаревшие окна вычищаются не чаще
 * раза в минуту — при очередном вызове, без таймера: таймер пришлось бы
 * останавливать при закрытии приложения.
 */
export class FixedWindowLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private lastSweep: number;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {
    this.lastSweep = now();
  }

  /** Засчитывает запрос; `false` — лимит окна исчерпан, запрос отклонить. */
  take(key: string): boolean {
    const now = this.now();
    this.sweep(now);
    const window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    if (window.count >= this.limit) return false;
    window.count++;
    return true;
  }

  /** Ключей в памяти — для теста очистки. */
  get size(): number {
    return this.windows.size;
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < SWEEP_INTERVAL_MS) return;
    this.lastSweep = now;
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key);
    }
  }
}

const SWEEP_INTERVAL_MS = 60_000;
