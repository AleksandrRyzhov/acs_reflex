import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { AppException, EMAIL_CODE_LENGTH, EMAIL_CODE_TTL_MINUTES } from '@reflex/shared';

/** Срок кода из письма (ADR-0034, п. 5). */
export const EMAIL_CODE_TTL_MS = EMAIL_CODE_TTL_MINUTES * 60_000;

/** Новый код — не чаще раза в минуту и не больше 10 писем за сутки на получателя (шаг 170, п. 2). */
export const EMAIL_CODE_MIN_INTERVAL_MS = 60_000;
export const EMAIL_CODE_DAILY_LIMIT = 10;
const DAY_MS = 24 * 60 * 60_000;

/** 6 цифр, равновероятно, с ведущими нулями. */
export function generateEmailCode(): string {
  return String(randomInt(0, 10 ** EMAIL_CODE_LENGTH)).padStart(EMAIL_CODE_LENGTH, '0');
}

/**
 * В БД — только SHA-256 от `id:код` (hex): одинаковые коды разных получателей
 * дают разные хэши, и перебрать 10⁶ кодов по таблице сразу для всех нельзя.
 */
export function hashEmailCode(recipientId: string, code: string): string {
  return createHash('sha256').update(`${recipientId}:${code}`).digest('hex');
}

/** Сравнение хэшей за постоянное время. */
export function emailCodeMatches(recipientId: string, code: string, storedHash: string): boolean {
  const actual = Buffer.from(hashEmailCode(recipientId, code), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Сколько писем с кодом ушло получателю — в памяти процесса (перезапуск
 * обнуляет счёт, как у проверочных писем шага 169).
 */
export class EmailCodeThrottle {
  private readonly sent = new Map<string, number[]>();

  /**
   * Можно ли отправить ещё: сутки — всегда, минута — только для повторной
   * отправки (смена адреса сразу после создания — не повтор). Иначе
   * `notificationRecipient.codeTooOften`.
   */
  check(recipientId: string, options: { minute: boolean }, now: number = Date.now()): void {
    const times = this.recent(recipientId, now);
    const last = times.at(-1);
    let waitMs = 0;
    if (options.minute && last !== undefined && now - last < EMAIL_CODE_MIN_INTERVAL_MS) {
      waitMs = last + EMAIL_CODE_MIN_INTERVAL_MS - now;
    }
    if (times.length >= EMAIL_CODE_DAILY_LIMIT) waitMs = Math.max(waitMs, times[0]! + DAY_MS - now);
    if (waitMs > 0) {
      throw new AppException('notificationRecipient.codeTooOften', { minutes: Math.max(1, Math.ceil(waitMs / 60_000)) });
    }
  }

  record(recipientId: string, now: number = Date.now()): void {
    this.sent.set(recipientId, [...this.recent(recipientId, now), now]);
  }

  private recent(recipientId: string, now: number): number[] {
    const times = (this.sent.get(recipientId) ?? []).filter((at) => now - at < DAY_MS);
    if (times.length === 0) this.sent.delete(recipientId);
    return times;
  }
}
