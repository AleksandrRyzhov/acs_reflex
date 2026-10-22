import { hashKey, partialMatchKey, type QueryKey } from '@tanstack/react-query';

/**
 * Окно пачки: человек 100 мс не замечает, а приём событий терминала и массовая
 * операция за это время успевают прислать свои кадры (шаг 195, ADR-0036).
 */
export const SSE_INVALIDATION_BATCH_MS = 100;

export interface InvalidationBatcherOptions {
  readonly delayMs: number;
  /** Один вызов на пачку — с ключами без повторов. */
  readonly flush: (keys: readonly QueryKey[]) => void;
  /** Вкладка свёрнута — перечитывать незачем, кроме срочного. */
  readonly isHidden: () => boolean;
  /** Ключи, которые перечитываются и в свёрнутой вкладке (звук тревоги на посту без фокуса). */
  readonly urgent: readonly QueryKey[];
}

/**
 * Копит ключи инвалидации из кадров SSE и отдаёт их пачкой.
 *
 * Без пачки 20 кадров за 50 мс — 20 вызовов `invalidateQueries`, и у TanStack
 * каждый следующий отменяет и перезапускает уже идущий запрос (`cancelRefetch`):
 * сервер делает работу по каждому. С пачкой каждый запрос перезапускается не
 * больше раза за окно.
 *
 * Свёрнутая вкладка не перечитывает ничего, кроме срочного: ключи ждут
 * `resume()` — оператор вернулся, и экран догоняет одной пачкой. Пять
 * свёрнутых вкладок у поста не умножают нагрузку на Pi впятеро.
 */
export class InvalidationBatcher {
  private readonly pending = new Map<string, QueryKey>();
  private readonly deferred = new Map<string, QueryKey>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: InvalidationBatcherOptions) {}

  add(keys: readonly QueryKey[]): void {
    if (keys.length === 0) return;
    for (const key of keys) this.pending.set(hashKey(key), key);
    this.timer ??= setTimeout(() => this.drain(), this.options.delayMs);
  }

  /** Вкладка снова видна — отложенное уходит одной пачкой. */
  resume(): void {
    if (this.deferred.size === 0) return;
    const keys = [...this.deferred.values()];
    this.deferred.clear();
    this.options.flush(keys);
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    this.deferred.clear();
  }

  private drain(): void {
    this.timer = null;
    const keys = [...this.pending.entries()];
    this.pending.clear();

    if (!this.options.isHidden()) {
      this.options.flush(keys.map(([, key]) => key));
      return;
    }

    const now: QueryKey[] = [];
    for (const [hash, key] of keys) {
      if (this.options.urgent.some((urgent) => partialMatchKey(key, urgent))) now.push(key);
      else this.deferred.set(hash, key);
    }
    if (now.length > 0) this.options.flush(now);
  }
}
