/**
 * Часть формата Bot API, которую читает сервер (core.telegram.org/bots/api), —
 * snake_case, как присылает Telegram. Id чатов укладываются в 52 бита — число JS
 * держит их точно; в БД они `bigint` (шаг 160).
 */

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  date: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  /** Группа стала супергруппой с этим id. */
  migrate_to_chat_id?: number;
}

export interface TelegramChatMember {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  user: TelegramUser;
}

/** `my_chat_member`: бота добавили в чат или исключили, заблокировали или разблокировали. */
export interface TelegramChatMemberUpdated {
  chat: TelegramChat;
  from: TelegramUser;
  date: number;
  old_chat_member: TelegramChatMember;
  new_chat_member: TelegramChatMember;
}

/** Нажатие инлайн-кнопки (шаг 218): `message` — сообщение с кнопкой, `data` — её `callback_data`. */
export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

/** Инлайн-кнопка под сообщением — только с `callback_data` (до 64 байт). */
export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  my_chat_member?: TelegramChatMemberUpdated;
  callback_query?: TelegramCallbackQuery;
}

/** Конверт Bot API: при успехе `result`, иначе `error_code` и `description`. */
export interface TelegramEnvelope<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}
