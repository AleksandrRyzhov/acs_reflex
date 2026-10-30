import { Logger } from '@nestjs/common';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { stripTelegramHtml, type TelegramHtml } from './html';
import { TelegramApiError, type TelegramErrorKind } from './telegram-api-error';
import type { TelegramEnvelope, TelegramInlineButton, TelegramUpdate, TelegramUser } from './telegram-types';

/**
 * DI-токен адреса Bot API. Тесты подставляют фейк
 * (`overrideProvider(TELEGRAM_API_BASE).useValue(fake.baseUrl)`).
 */
export const TELEGRAM_API_BASE = Symbol('TELEGRAM_API_BASE');
export const DEFAULT_TELEGRAM_API_BASE = 'https://api.telegram.org';

/** Все методы, кроме `getUpdates`: у того — свой таймаут long polling плюс этот запас. */
export const TELEGRAM_REQUEST_TIMEOUT_MS = 15_000;
export const TELEGRAM_LONG_POLL_MARGIN_MS = 10_000;

export interface TelegramClientOptions {
  token: string;
  proxyUrl: string | null;
}

/** Исход каждого вызова — для TelegramBotState (статус, health). Отмена вызывающим не сообщается. */
export type TelegramCallOutcome = { ok: true } | { ok: false; error: TelegramApiError };

export interface TelegramClientSettings {
  baseUrl: string;
  onOutcome?: (outcome: TelegramCallOutcome) => void;
}

export interface TelegramBotIdentity {
  id: number;
  username: string;
  firstName: string;
}

/**
 * Bot API на встроенном `fetch` (ADR-0032, п. 1): без библиотек, JSON туда и
 * обратно, файлы — `FormData`, необязательный HTTP(S)-прокси — опция `proxy` Bun.
 *
 * Токен стоит в пути URL, поэтому ни URL, ни исходная ошибка `fetch` не попадают
 * ни в лог, ни в ошибку: в лог — метод, вид и код. Тексты сообщений и ответы тоже
 * не логируются — в них ФИО. Токен — в `#private`-поле: его не видно, даже если
 * напечатать сам объект клиента.
 */
export class TelegramClient {
  private readonly logger = new Logger(TelegramClient.name);
  private readonly throttled = new ThrottledLog(this.logger);
  readonly #token: string;
  readonly #proxyUrl: string | null;

  constructor(
    options: TelegramClientOptions,
    private readonly settings: TelegramClientSettings,
  ) {
    this.#token = options.token;
    this.#proxyUrl = options.proxyUrl;
  }

  async getMe(): Promise<TelegramBotIdentity> {
    const me = await this.call<TelegramUser>('getMe', {}, TELEGRAM_REQUEST_TIMEOUT_MS);
    return { id: me.id, username: me.username ?? '', firstName: me.first_name };
  }

  /**
   * Long polling (ADR-0032, п. 1): Telegram держит запрос до `timeoutSeconds`.
   * `allowedUpdates` Telegram запоминает до следующего вызова с другим списком.
   */
  getUpdates(
    offset: number,
    timeoutSeconds: number,
    signal: AbortSignal,
    allowedUpdates?: readonly string[],
  ): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>(
      'getUpdates',
      { offset, timeout: timeoutSeconds, ...(allowedUpdates ? { allowed_updates: allowedUpdates } : {}) },
      timeoutSeconds * 1000 + TELEGRAM_LONG_POLL_MARGIN_MS,
      signal,
    );
  }

  /**
   * Сообщение в чат. Принимает только `TelegramHtml` — подстановки в нём уже
   * экранированы (шаг 162). `plain` — повтор без разметки, когда Telegram её не
   * разобрал: теги вырезаются, `parse_mode` не передаётся.
   */
  async sendMessage(chatId: bigint, html: TelegramHtml, options: TelegramSendOptions = {}): Promise<void> {
    await this.call(
      'sendMessage',
      {
        chat_id: chatId.toString(),
        ...formatted('text', html, options.plain),
        ...(options.disablePreview ? { link_preview_options: { is_disabled: true } } : {}),
        ...(options.button ? { reply_markup: { inline_keyboard: [[options.button]] } } : {}),
      },
      TELEGRAM_REQUEST_TIMEOUT_MS,
    );
  }

  /**
   * Ответ на нажатие кнопки (шаг 218): без него у человека крутятся часики.
   * `text` — всплывающая подсказка, до 200 знаков.
   */
  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.call(
      'answerCallbackQuery',
      { callback_query_id: callbackQueryId, ...(text !== undefined ? { text } : {}) },
      TELEGRAM_REQUEST_TIMEOUT_MS,
    );
  }

  /** Убрать кнопки под сообщением бота (шаг 218): пустая клавиатура. */
  async removeInlineKeyboard(chatId: bigint, messageId: number): Promise<void> {
    await this.call(
      'editMessageReplyMarkup',
      { chat_id: chatId.toString(), message_id: messageId, reply_markup: { inline_keyboard: [] } },
      TELEGRAM_REQUEST_TIMEOUT_MS,
    );
  }

  async sendPhoto(chatId: bigint, jpeg: Uint8Array, caption: TelegramHtml, options: TelegramSendOptions = {}): Promise<void> {
    const form = new FormData();
    form.set('chat_id', chatId.toString());
    form.set('photo', new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), 'photo.jpg');
    setFormatted(form, 'caption', caption, options.plain);
    await this.call('sendPhoto', form, TELEGRAM_REQUEST_TIMEOUT_MS);
  }

  async sendDocument(
    chatId: bigint,
    file: { name: string; bytes: Uint8Array; mime: string },
    caption: TelegramHtml,
    options: TelegramSendOptions = {},
  ): Promise<void> {
    const form = new FormData();
    form.set('chat_id', chatId.toString());
    form.set('document', new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mime }), file.name);
    setFormatted(form, 'caption', caption, options.plain);
    await this.call('sendDocument', form, TELEGRAM_REQUEST_TIMEOUT_MS);
  }

  private async call<T>(
    method: string,
    body: Record<string, unknown> | FormData,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.settings.baseUrl}/bot${this.#token}/${method}`, {
        method: 'POST',
        ...(body instanceof FormData
          ? { body }
          : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        ...(this.#proxyUrl ? { proxy: this.#proxyUrl } : {}),
      });
      text = await response.text();
    } catch {
      // Исходная ошибка отбрасывается намеренно: в её message или `path` бывает URL с токеном.
      if (signal?.aborted) throw new TelegramApiError(method, 'network', null);
      throw this.fail(method, timeout.aborted ? 'timeout' : 'network', null);
    }

    const envelope = parseEnvelope<T>(text);
    if (envelope?.ok === true && response.ok) {
      this.settings.onOutcome?.({ ok: true });
      return envelope.result as T;
    }
    // Прокси или шлюз может ответить своей страницей вместо конверта.
    const parameters = envelope?.parameters;
    throw this.fail(method, 'api', envelope?.error_code ?? response.status, {
      ...(envelope?.description !== undefined ? { description: envelope.description } : {}),
      ...(parameters?.retry_after !== undefined ? { retryAfterSeconds: parameters.retry_after } : {}),
      ...(parameters?.migrate_to_chat_id !== undefined
        ? { migrateToChatId: BigInt(parameters.migrate_to_chat_id) }
        : {}),
    });
  }

  private fail(
    method: string,
    kind: TelegramErrorKind,
    code: number | null,
    details?: ConstructorParameters<typeof TelegramApiError>[3],
  ): TelegramApiError {
    const error = new TelegramApiError(method, kind, code, details);
    // С ограничением частоты: опрос (шаг 160) повторял бы ту же строку каждые несколько секунд, пока Telegram недоступен.
    this.throttled.warn(`${method}:${kind}:${code ?? ''}`, error.message);
    this.settings.onOutcome?.({ ok: false, error });
    return error;
  }
}

export interface TelegramSendOptions {
  disablePreview?: boolean;
  /** Без разметки: теги вырезаны, `parse_mode` не передаётся. */
  plain?: boolean;
  /** Одна инлайн-кнопка под текстом (шаг 218). */
  button?: TelegramInlineButton;
}

function formatted(field: string, html: TelegramHtml, plain: boolean | undefined): Record<string, string> {
  return plain ? { [field]: stripTelegramHtml(html) } : { [field]: html.html, parse_mode: 'HTML' };
}

function setFormatted(form: FormData, field: string, html: TelegramHtml, plain: boolean | undefined): void {
  for (const [name, value] of Object.entries(formatted(field, html, plain))) form.set(name, value);
}

function parseEnvelope<T>(text: string): TelegramEnvelope<T> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && 'ok' in parsed ? (parsed as TelegramEnvelope<T>) : null;
  } catch {
    return null;
  }
}
