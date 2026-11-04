/**
 * Кто может говорить с мостом (ADR-0047, п. 3): только личный чат,
 * у которого и `from.id`, и `chat.id` равны DEV_NOTIFY_TG_CHAT_ID.
 * Чужое не читается в журнал — снаружи остаётся только счётчик.
 */
import type { TgUpdate } from './telegram';

/** Предел `callback_data` в Bot API. Длиннее — не наше и не выполняется. */
export const CALLBACK_DATA_MAX_BYTES = 64;

export type Incoming =
  | { kind: 'none' }
  | { kind: 'drop' }
  | { kind: 'text'; text: string }
  | { kind: 'callback'; callbackId: string; data: string };

export function callbackTooLong(data: string): boolean {
  return new TextEncoder().encode(data).length > CALLBACK_DATA_MAX_BYTES;
}

export function isAllowedActor(
  fromId: string | null,
  chatId: string | null,
  chatType: string | null,
  allowedChatId: string,
): boolean {
  return fromId === allowedChatId && chatId === allowedChatId && chatType === 'private';
}

export function inspect(update: TgUpdate, allowedChatId: string): Incoming {
  const callback = update.callback_query;
  if (callback) {
    const chat = callback.message?.chat ?? null;
    const allowed = isAllowedActor(
      String(callback.from.id),
      chat ? String(chat.id) : null,
      chat?.type ?? null,
      allowedChatId,
    );
    if (!allowed) return { kind: 'drop' };
    return { kind: 'callback', callbackId: callback.id, data: callback.data ?? '' };
  }

  const message = update.message;
  if (!message) return { kind: 'none' };
  const allowed = isAllowedActor(
    message.from ? String(message.from.id) : null,
    String(message.chat.id),
    message.chat.type,
    allowedChatId,
  );
  if (!allowed) return { kind: 'drop' };
  const text = message.text?.trim() ?? '';
  if (!text) return { kind: 'none' };
  return { kind: 'text', text };
}
