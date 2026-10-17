import { NOTIFICATION_MESSAGES, type NotificationPriority, type NotificationText } from '@reflex/shared';
import { hhmm } from './format-notification';

export interface BurstSettings {
  /** Сообщений за окно, после которых — сводка: шестое за минуту уже сворачивается. */
  readonly threshold: number;
  /** Окно счёта и период сводки, мс. */
  readonly windowMs: number;
  /** Строк в сводке, дальше — «и ещё N». */
  readonly maxLines: number;
}

export const DEFAULT_BURST_SETTINGS: BurstSettings = { threshold: 5, windowMs: 60_000, maxLines: 30 };

/** Сообщение, которое может уйти строкой сводки. */
export interface BurstItem {
  /** Момент события — время строки сводки. */
  readonly at: Date;
  /** «14:02 Иванов И. И. → Офис». */
  readonly line: string;
  /** Проход, приход или уход: сводка из одних проходов — «Проходы …». */
  readonly passageLike: boolean;
  readonly priority: NotificationPriority;
  /** Строка `notification_fold_items` свёрнутого (шаг 190): по ней сводка собирается после перезапуска. */
  readonly id?: string;
}

export interface BurstSummary {
  readonly key: string;
  readonly items: readonly BurstItem[];
}

interface KeyState {
  /** Моменты отправленных по одному за последнее окно. */
  sent: number[];
  /** Режим сводки: строки копятся до `since + windowMs`. */
  folding: { since: number; items: BurstItem[] } | null;
}

/**
 * Сводка при всплеске (шаг 164; ADR-0032, п. 7). Ключ — пара (правило,
 * получатель Telegram). Больше `threshold` сообщений за `windowMs` — режим
 * сводки: строки копятся и раз в окно уходят одним сообщением. Окно, за которое
 * накопилось не больше `threshold`, возвращает ключ к отправке по одному.
 * Тревоги (`alarm`) не сворачиваются и не считаются никогда.
 *
 * Время — параметром: класс не знает часов, маршрутизатор зовёт `due(now)` по
 * своему таймеру.
 */
export class BurstFolder {
  private readonly states = new Map<string, KeyState>();

  constructor(private readonly settings: BurstSettings = DEFAULT_BURST_SETTINGS) {}

  /** `send` — отправить сейчас по одному; `folded` — строка ушла в сводку. */
  offer(key: string, item: BurstItem, now: number): 'send' | 'folded' {
    if (item.priority === 'alarm') return 'send';
    let state = this.states.get(key);
    if (!state) {
      state = { sent: [], folding: null };
      this.states.set(key, state);
    }
    if (state.folding) {
      state.folding.items.push(item);
      return 'folded';
    }
    state.sent = state.sent.filter((at) => at > now - this.settings.windowMs);
    if (state.sent.length >= this.settings.threshold) {
      state.folding = { since: now, items: [item] };
      state.sent = [];
      return 'folded';
    }
    state.sent.push(now);
    return 'send';
  }

  /**
   * Сводки, чьё окно прошло. За окно накопилось не больше порога — ключ
   * возвращается к отправке по одному (накопленное всё равно уходит сводкой);
   * больше — следующее окно тоже сводкой.
   */
  due(now: number): BurstSummary[] {
    const summaries: BurstSummary[] = [];
    for (const [key, state] of this.states) {
      const folding = state.folding;
      if (folding === null) {
        // Тихий ключ ничего не помнит: память не растёт от разовых правил.
        if (state.sent.every((at) => at <= now - this.settings.windowMs)) this.states.delete(key);
        continue;
      }
      if (now < folding.since + this.settings.windowMs) continue;
      if (folding.items.length > 0) summaries.push({ key, items: folding.items });
      state.folding = folding.items.length > this.settings.threshold ? { since: now, items: [] } : null;
    }
    return summaries;
  }

  /** Срок текущей сводки ключа (`since + windowMs`); не в режиме сводки — `null`. */
  dueAt(key: string): number | null {
    const folding = this.states.get(key)?.folding;
    return folding ? folding.since + this.settings.windowMs : null;
  }

  /**
   * Запуск (шаг 190): накопленное до перезапуска — режим сводки с прежним
   * сроком `since + windowMs`. Счёт «ушедших по одному» — с нуля. Уже
   * свёрнутое после запуска остаётся в той же сводке, срок — ранний.
   */
  restore(key: string, since: number, items: readonly BurstItem[]): void {
    const state = this.states.get(key);
    const folding = state?.folding;
    this.states.set(key, {
      sent: [],
      folding: {
        since: folding ? Math.min(folding.since, since) : since,
        items: [...items, ...(folding?.items ?? [])],
      },
    });
  }

  /** Ключей с состоянием — для тестов. */
  get size(): number {
    return this.states.size;
  }
}

/** «Проходы 14:02–14:03 (23):» + до `maxLines` строк «• …» + «и ещё N». */
export function summarizeBurst(items: readonly BurstItem[], timeZone: string, maxLines: number): NotificationText {
  const ordered = [...items].sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = ordered[0]!;
  const last = ordered.at(-1)!;
  const lines = ordered.slice(0, maxLines).map((item) => NOTIFICATION_MESSAGES.events.burstBullet(item.line));
  if (ordered.length > maxLines) lines.push(NOTIFICATION_MESSAGES.events.burstMore(ordered.length - maxLines));
  return {
    title: NOTIFICATION_MESSAGES.events.burstTitle(
      ordered.every((item) => item.passageLike),
      hhmm(first.at, timeZone),
      hhmm(last.at, timeZone),
      ordered.length,
    ),
    lines,
  };
}
