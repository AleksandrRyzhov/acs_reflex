import { z } from 'zod';

/**
 * Токен бота от @BotFather: `<id бота>:<секрет>` (ADR-0032, п. 2). Проверяется
 * только форма — принял ли его Telegram, сервер узнаёт `getMe` до сохранения.
 */
export const TELEGRAM_BOT_TOKEN_PATTERN = /^\d{6,12}:[A-Za-z0-9_-]{30,64}$/;

/** HTTP(S)-прокси до Telegram; логин и пароль в адресе допустимы (`http://логин:пароль@host:port`). */
function isProxyUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * `PUT /telegram/bot` (шаг 159). Токен — только если меняется: сохранённый
 * клиенту не отдаётся, и форма приходит с пустым полем. Прокси так же: не
 * передан — прежний, `null` — убрать, строка — новый адрес (сохранённый адрес
 * тоже не отдаётся: в нём может быть пароль).
 */
export const saveTelegramBotSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(TELEGRAM_BOT_TOKEN_PATTERN, 'Токен выглядит как 123456789:AAE… — скопируйте его из @BotFather целиком')
    .optional(),
  proxyUrl: z
    .string()
    .trim()
    .max(512, 'Не длиннее 512 символов')
    .refine(isProxyUrl, 'Адрес прокси — http:// или https://, например http://10.0.0.5:3128')
    .nullable()
    .optional(),
  enabled: z.boolean(),
});

export type SaveTelegramBotDto = z.infer<typeof saveTelegramBotSchema>;

/**
 * Состояние бота:
 * - `off` — токена нет или бот выключен;
 * - `ok` — последний вызов Bot API удался (или вызовов с запуска ещё не было);
 * - `error` — последний вызов не удался, код — в `lastErrorCode`;
 * - `keyMismatch` — токен зашифрован другим PIN_MASTER_KEY: его нужно ввести заново.
 */
export const TELEGRAM_BOT_STATUSES = ['off', 'ok', 'error', 'keyMismatch'] as const;
export type TelegramBotStatus = (typeof TELEGRAM_BOT_STATUSES)[number];

/**
 * Код последней ошибки Bot API: HTTP-код ответа Telegram (`401` — токен отозван,
 * `429` — слишком часто) или вид сбоя без ответа.
 */
export type TelegramBotErrorCode = number | 'network' | 'timeout';

/** `GET /telegram/bot`. Ни токена, ни адреса прокси — только признаки. */
export interface TelegramBotView {
  /** Токен сохранён. */
  configured: boolean;
  enabled: boolean;
  /** Имя бота из `getMe` без `@`; `null` — бот ещё не подключён. */
  botUsername: string | null;
  proxyConfigured: boolean;
  status: TelegramBotStatus;
  lastErrorCode: TelegramBotErrorCode | null;
  /** Последний удачный вызов Bot API с запуска сервера, ISO. */
  lastOkAt: string | null;
  /** Доставка в Telegram с запуска сервера (шаг 162): отправлено, ошибок, выброшено, в очереди. */
  delivery: TelegramDeliveryCounters;
}

export interface TelegramDeliveryCounters {
  sent: number;
  failed: number;
  dropped: number;
  queued: number;
}
