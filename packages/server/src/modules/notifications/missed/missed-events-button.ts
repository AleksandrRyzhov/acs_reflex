import { NOTIFICATION_MESSAGES } from '@reflex/shared';
import type { TelegramInlineButton } from '../telegram/telegram-types';

/** `missed:<uuid>` — 43 байта при пределе Telegram в 64. */
const PREFIX = 'missed:';
const DATA_PATTERN = /^missed:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Кнопка «Показать пропущенные» под сводкой «за время без связи» (шаг 218). */
export function missedEventsButton(batchId: string): TelegramInlineButton {
  return { text: NOTIFICATION_MESSAGES.missed.button, callback_data: `${PREFIX}${batchId}` };
}

/** Ключ списка из `callback_data`; чужая или испорченная кнопка — `null`. */
export function parseMissedEventsData(data: string | undefined): string | null {
  return data === undefined ? null : (DATA_PATTERN.exec(data)?.[1] ?? null);
}
