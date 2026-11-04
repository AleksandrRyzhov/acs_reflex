/**
 * Вызовы Bot API. Адрес — DEV_TG_API_BASE (в тестах фейк).
 * Токен стоит в пути URL, поэтому ни URL, ни исходная ошибка fetch не попадают
 * в сообщение, стек и cause.
 */

const DEFAULT_TIMEOUT_MS = 15_000;

export class DevTelegramError extends Error {
  readonly retryAfterSeconds: number | null;
  readonly markup: boolean;

  constructor(
    readonly method: string,
    readonly kind: 'network' | 'timeout' | 'api',
    readonly status: number | null,
    options: { retryAfterSeconds?: number; markup?: boolean } = {},
  ) {
    super(`Telegram ${method}: ${kind}${status === null ? '' : ` ${status}`}`);
    this.name = 'DevTelegramError';
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.markup = options.markup ?? false;
  }
}

export interface DevTelegramOptions {
  token: string;
  baseUrl: string;
  timeoutMs?: number;
}

interface ApiBody {
  ok?: boolean;
  description?: string;
  parameters?: { retry_after?: number };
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

  sendMessage(chatId: string, text: string, html: boolean, signal?: AbortSignal): Promise<void> {
    return this.call(
      'sendMessage',
      {
        chat_id: chatId,
        text,
        link_preview_options: { is_disabled: true },
        ...(html ? { parse_mode: 'HTML' } : {}),
      },
      signal,
    );
  }

  sendDocument(chatId: string, filename: string, content: string, caption: string, signal?: AbortSignal): Promise<void> {
    const form = new FormData();
    form.set('chat_id', chatId);
    form.set('document', new Blob([content], { type: 'text/markdown' }), filename);
    if (caption) form.set('caption', caption);
    return this.call('sendDocument', form, signal);
  }

  private async call(method: string, body: Record<string, unknown> | FormData, signal?: AbortSignal): Promise<void> {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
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
    if (response.ok && parsed?.ok === true) return;

    const description = typeof parsed?.description === 'string' ? parsed.description : '';
    const markup = response.status === 400 && /can't parse|parse entities|unsupported start tag/i.test(description);
    const retryAfter = response.status === 429 ? (parsed?.parameters?.retry_after ?? 1) : undefined;
    throw new DevTelegramError(method, 'api', response.status, {
      ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
      markup,
    });
  }
}
