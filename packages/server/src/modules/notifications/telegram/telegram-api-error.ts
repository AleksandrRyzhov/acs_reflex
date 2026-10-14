/**
 * Как не удался вызов Bot API:
 * - `api` — Telegram (или прокси) ответил ошибкой, `code` — её код;
 * - `network` — ответа нет: соединение отвергнуто или оборвано, DNS, прокси недоступен;
 * - `timeout` — ответа нет вовремя.
 */
export type TelegramErrorKind = 'api' | 'network' | 'timeout';

/**
 * Неудачный вызов Bot API. В сообщении — только метод, вид и код: токен стоит в
 * пути URL (ADR-0032, п. 2), а ошибка `fetch` может этот URL процитировать —
 * поэтому исходная ошибка не хранится в `cause` и не логируется. `description` —
 * текст самого Telegram («Forbidden: bot was blocked by the user»): ни токена,
 * ни текста сообщения в нём нет.
 */
export class TelegramApiError extends Error {
  readonly retryAfterSeconds?: number;
  readonly migrateToChatId?: bigint;
  readonly description?: string;

  constructor(
    readonly method: string,
    readonly kind: TelegramErrorKind,
    readonly code: number | null,
    details: { description?: string; retryAfterSeconds?: number; migrateToChatId?: bigint } = {},
  ) {
    super(`Telegram ${method}: ${kind}${code === null ? '' : ` ${code}`}`);
    this.name = 'TelegramApiError';
    if (details.description !== undefined) this.description = details.description;
    if (details.retryAfterSeconds !== undefined) this.retryAfterSeconds = details.retryAfterSeconds;
    if (details.migrateToChatId !== undefined) this.migrateToChatId = details.migrateToChatId;
  }
}
