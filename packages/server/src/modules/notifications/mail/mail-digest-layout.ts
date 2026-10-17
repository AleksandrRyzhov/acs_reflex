import { zonedDateString } from '@reflex/shared';
import type { MailDigestRow, MailLayout } from '../delivery/delivery-types';
import { formatEventTime, formatRangeTime, hhmm, hhmmss } from '../router/format-notification';

/** Строк в письме-сводке; остальные — «и ещё N». */
export const MAIL_DIGEST_MAX_ROWS = 200;

/** Событие сводки с уже известной отметкой кадра. */
export interface MailDigestEntry {
  readonly at: Date;
  readonly icon: string;
  readonly event: string;
  readonly door: string | null;
  readonly direction: string | null;
  readonly photo: boolean;
}

export type MailDigestLayout = Extract<MailLayout, { kind: 'digest' }>;

/**
 * Таблица письма-сводки (шаги 170, 190): одна и та же у письма, собранного
 * `MailDigest`, и у письма, восстановленного из БД после перезапуска.
 * `count`, `fromAt`, `toAt` — по всем событиям сводки, `entries` — строки
 * таблицы (не больше 200, остальное — «и ещё N»). Сутки одни — время без даты.
 */
export function mailDigestLayout(
  ruleName: string,
  count: number,
  fromAt: Date,
  toAt: Date,
  entries: readonly MailDigestEntry[],
  timeZone: string,
): MailDigestLayout {
  const sameDay = zonedDateString(fromAt, timeZone) === zonedDateString(toAt, timeZone);
  const range = sameDay ? hhmm : formatRangeTime;
  const rows: MailDigestRow[] = entries.map((entry) => ({
    time: sameDay ? hhmmss(entry.at, timeZone) : formatEventTime(entry.at, timeZone),
    icon: entry.icon,
    event: entry.event,
    door: entry.door,
    direction: entry.direction,
    photo: entry.photo,
  }));
  return { kind: 'digest', ruleName, count, from: range(fromAt, timeZone), to: range(toAt, timeZone), rows };
}
