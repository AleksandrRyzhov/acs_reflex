/**
 * Вызовы Bot API. Адрес — DEV_TG_API_BASE (в тестах фейк).
 * Токен стоит в пути URL, поэтому ни URL, ни исходная ошибка fetch не попадают
 * в сообщение, стек и cause.
 */

const DEFAULT_TIMEOUT_MS = 15_000;

export class DevTelegramError extends Error {
  readonly retryAfterSeconds: number | null;
  readonly markup: boolean;
  /** Текст Telegram, не наше сообщение: в `message` его нет, чтобы не попасть в журнал целиком. */
  readonly description: string;

  constructor(
    readonly method: string,
    readonly kind: 'network' | 'timeout' | 'api',
    readonly status: number | null,
    options: { retryAfterSeconds?: number; markup?: boolean; description?: string } = {},
  ) {
    super(`Telegram ${method}: ${kind}${status === null ? '' : ` ${status}`}`);
    this.name = 'DevTelegramError';
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.markup = options.markup ?? false;
    this.description = options.description ?? '';
  }
}

/** Правка с тем же текстом — Telegram так отвечает, это не сбой. */
export function isBenignEdit(error: unknown): boolean {
  return (
    error instanceof DevTelegramError && error.status === 400 && /message is not modified/i.test(error.description)
  );
}

export interface DevTelegramOptions {
  token: string;
  baseUrl: string;
  timeoutMs?: number;
}

export interface TgInlineButton {
  text: string;
  data: string;
}

/** Либо инлайн-кнопки, либо постоянная клавиатура: в одном сообщении Telegram не совмещает. */
export interface TgMarkup {
  inline?: TgInlineButton[][];
  reply?: string[][];
}

export interface TgUser {
  id: number;
}

export interface TgChat {
  id: number;
  type: string;
}

export interface TgMessage {
  messageId: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
}

export interface TgCallback {
  id: string;
  from: TgUser;
  data?: string;
  message?: TgMessage;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
}

interface ApiBody {
  ok?: boolean;
  description?: string;
  parameters?: { retry_after?: number };
  result?: unknown;
}

export class DevTelegram {
  readonly #token: string;
  readonly #baseUrl: string;
  readonly #timeoutMs: number;

  constructor(options: DevTelegramOptions) {
    this.#token = options.token;
    this.#baseUrl = options.baseUrl.replace(/\/$/, '');
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async sendMessage(
    chatId: string,
    text: string,
    html: boolean,
    signal?: AbortSignal,
    markup?: TgMarkup,
  ): Promise<number> {
    const body = await this.call(
      'sendMessage',
      {
        chat_id: chatId,
        text,
        link_preview_options: { is_disabled: true },
        ...(html ? { parse_mode: 'HTML' } : {}),
        ...markupBody(markup),
      },
      signal,
    );
    const messageId = messageIdOf(body.result);
    if (messageId === null) throw new DevTelegramError('sendMessage', 'api', null);
    return messageId;
  }

  sendDocument(chatId: string, filename: string, content: string, caption: string, signal?: AbortSignal): Promise<void> {
    const form = new FormData();
    form.set('chat_id', chatId);
    form.set('document', new Blob([content], { type: 'text/markdown' }), filename);
    if (caption) form.set('caption', caption);
    return this.call('sendDocument', form, signal).then(() => undefined);
  }

  editMessageText(chatId: string, messageId: number, text: string, html: boolean, signal?: AbortSignal): Promise<void> {
    return this.call(
      'editMessageText',
      {
        chat_id: chatId,
        message_id: messageId,
        text,
        link_preview_options: { is_disabled: true },
        ...(html ? { parse_mode: 'HTML' } : {}),
      },
      signal,
    ).then(() => undefined);
  }

  answerCallbackQuery(callbackQueryId: string, text: string | null, signal?: AbortSignal): Promise<void> {
    return this.call(
      'answerCallbackQuery',
      { callback_query_id: callbackQueryId, ...(text ? { text: text.slice(0, 200) } : {}) },
      signal,
    ).then(() => undefined);
  }

  setMyCommands(commands: { command: string; description: string }[], signal?: AbortSignal): Promise<void> {
    return this.call('setMyCommands', { commands }, signal).then(() => undefined);
  }

  /**
   * Long polling. Таймаут запроса больше `timeoutSeconds`, иначе клиент оборвёт ожидание Telegram.
   * `offset` 0 — ещё ничего не подтверждено.
   */
  async getUpdates(offset: number, timeoutSeconds: number, signal?: AbortSignal): Promise<TgUpdate[]> {
    const body = await this.call(
      'getUpdates',
      { offset, timeout: timeoutSeconds, allowed_updates: ['message', 'callback_query'] },
      signal,
      timeoutSeconds * 1000 + 5_000,
    );
    if (!Array.isArray(body.result)) throw new DevTelegramError('getUpdates', 'api', null);
    const updates: TgUpdate[] = [];
    for (const item of body.result) {
      const update = parseUpdate(item);
      if (update) updates.push(update);
    }
    updates.sort((a, b) => a.update_id - b.update_id);
    return updates;
  }

  private async call(
    method: string,
    body: Record<string, unknown> | FormData,
    signal?: AbortSignal,
    timeoutMs = this.#timeoutMs,
  ): Promise<ApiBody> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
    let response: Response;
    let raw = '';
    try {
      response = await fetch(`${this.#baseUrl}/bot${this.#token}/${method}`, {
        method: 'POST',
        ...(body instanceof FormData
          ? { body }
          : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        signal: combined,
      });
      raw = await response.text();
    } catch {
      // Исходную ошибку не храним: в message бывает URL, а в нём токен.
      throw new DevTelegramError(method, timeout.aborted ? 'timeout' : 'network', null);
    }

    let parsed: ApiBody | null = null;
    try {
      const value: unknown = raw ? JSON.parse(raw) : null;
      if (value && typeof value === 'object') parsed = value as ApiBody;
    } catch {
      parsed = null;
    }
    if (response.ok && parsed?.ok === true) return parsed;

    const description = typeof parsed?.description === 'string' ? parsed.description : '';
    const markup = response.status === 400 && /can't parse|parse entities|unsupported start tag/i.test(description);
    const retryAfter = response.status === 429 ? (parsed?.parameters?.retry_after ?? 1) : undefined;
    throw new DevTelegramError(method, 'api', response.status, {
      ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
      markup,
      description,
    });
  }
}

function markupBody(markup: TgMarkup | undefined): Record<string, unknown> {
  if (markup?.inline && markup.inline.length > 0) {
    return {
      reply_markup: {
        inline_keyboard: markup.inline.map((row) => row.map((button) => ({ text: button.text, callback_data: button.data }))),
      },
    };
  }
  if (markup?.reply && markup.reply.length > 0) {
    return {
      reply_markup: {
        keyboard: markup.reply.map((row) => row.map((text) => ({ text }))),
        resize_keyboard: true,
        is_persistent: true,
      },
    };
  }
  return {};
}

function messageIdOf(result: unknown): number | null {
  if (!result || typeof result !== 'object') return null;
  const id = (result as { message_id?: unknown }).message_id;
  return typeof id === 'number' ? id : null;
}

function parseUpdate(value: unknown): TgUpdate | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { update_id?: unknown; message?: unknown; callback_query?: unknown };
  if (typeof raw.update_id !== 'number') return null;
  const update: TgUpdate = { update_id: raw.update_id };
  const message = parseMessage(raw.message);
  if (message) update.message = message;
  const callback = parseCallback(raw.callback_query);
  if (callback) update.callback_query = callback;
  return update;
}

function parseMessage(value: unknown): TgMessage | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { message_id?: unknown; text?: unknown; chat?: unknown; from?: unknown };
  const chat = parseChat(raw.chat);
  if (!chat) return null;
  const from = parseUser(raw.from);
  return {
    messageId: typeof raw.message_id === 'number' ? raw.message_id : 0,
    chat,
    ...(from ? { from } : {}),
    ...(typeof raw.text === 'string' ? { text: raw.text } : {}),
  };
}

function parseCallback(value: unknown): TgCallback | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { id?: unknown; data?: unknown; from?: unknown; message?: unknown };
  const from = parseUser(raw.from);
  if (typeof raw.id !== 'string' || !from) return null;
  const message = parseMessage(raw.message);
  return {
    id: raw.id,
    from,
    ...(typeof raw.data === 'string' ? { data: raw.data } : {}),
    ...(message ? { message } : {}),
  };
}

function parseChat(value: unknown): TgChat | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { id?: unknown; type?: unknown };
  if (typeof raw.id !== 'number' || typeof raw.type !== 'string') return null;
  return { id: raw.id, type: raw.type };
}

function parseUser(value: unknown): TgUser | null {
  if (!value || typeof value !== 'object') return null;
  const id = (value as { id?: unknown }).id;
  return typeof id === 'number' ? { id } : null;
}
