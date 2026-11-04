/**
 * Фейковый Telegram Bot API для тестов (шаг 159) — по образцу
 * startFakeIsapiDevice: `Bun.serve` на порту 0, тест поднимает свой и
 * останавливает в `afterAll`. Сервер направляется на него так:
 * `overrideProvider(TELEGRAM_API_BASE).useValue(fake.baseUrl)`.
 *
 * - токен — из пути `/bot<токен>/<метод>`; не зарегистрированный `registerBot`
 *   получает 401 Unauthorized, как от Telegram;
 * - `getMe`; `getUpdates` выдаёт очередь, которую тест наполняет `pushUpdate`,
 *   и держит запрос до его `timeout`, пока очередь пуста; `offset` подтверждает
 *   всё до него, как в Telegram;
 * - `sendMessage`, `sendPhoto`, `sendDocument` запоминаются в `sent` (с инлайн-кнопкой, шаг 218);
 * - `answerCallbackQuery` — в `answers`, `editMessageReplyMarkup` — в `edits`;
 * - `failNext` — следующий запрос (указанного метода, если задан) отказывает:
 *   код ошибки с описанием Telegram (429 с `retry_after`, 403, 400 chat not
 *   found, `migrate_to_chat_id`) или `'drop'` — соединение рвётся без ответа.
 */
import type { TelegramUpdate } from '../modules/notifications/telegram/telegram-types';

export interface FakeTelegramBot {
  token: string;
  id: number;
  username: string;
  firstName: string;
}

export interface FakeTelegramSent {
  method: 'sendMessage' | 'sendPhoto' | 'sendDocument';
  token: string;
  chatId: string;
  /** Текст `sendMessage`, подпись фото или документа. */
  text: string;
  parseMode: string | null;
  file: { name: string; mime: string; size: number } | null;
  /** Первая инлайн-кнопка `reply_markup` (шаг 218). */
  button: { text: string; data: string } | null;
  /** Подписи постоянной клавиатуры, если в этом сообщении она есть. */
  reply: string[] | null;
}

/** `editMessageText` — правка уже отправленного сообщения. */
export interface FakeTelegramTextEdit {
  chatId: string;
  messageId: number;
  text: string;
  parseMode: string | null;
}

/** `answerCallbackQuery` — ответ на нажатие кнопки. */
export interface FakeTelegramAnswer {
  callbackQueryId: string;
  text: string | null;
}

/** `editMessageReplyMarkup`: `buttons` — сколько кнопок осталось. */
export interface FakeTelegramEdit {
  chatId: string;
  messageId: number;
  buttons: number;
}

export type FakeTelegramFault =
  | 'drop'
  | { code: 429; retryAfter: number }
  | { code: 403; description?: string }
  | { code: 400; description?: string; migrateToChatId?: number }
  | { code: number; description?: string };

type QueuedFault = { fault: FakeTelegramFault; method: string | null };

const DESCRIPTIONS: Record<number, string> = {
  400: 'Bad Request: chat not found',
  401: 'Unauthorized',
  403: 'Forbidden: bot was blocked by the user',
  404: 'Not Found',
  409: 'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running',
  500: 'Internal Server Error',
};

/** Токен нужной формы для бота `id`: `<id>:<35 символов>`. */
export function fakeBotToken(id: number, salt = 'x'): string {
  return `${id}:AA${salt.repeat(33).slice(0, 33)}`;
}

/** Как в fake-isapi-device: тело, падающее до первого байта, заставляет Bun оборвать сокет. */
function dropConnection(): Response {
  return new Response(
    new ReadableStream({
      pull(controller) {
        controller.error();
      },
    }),
  );
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function apiError(code: number, description: string, parameters?: Record<string, number>): Response {
  return json(code, { ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) });
}

export class FakeTelegram {
  readonly sent: FakeTelegramSent[] = [];
  /** Все запросы по порядку: метод и токен — для «звал ли сервер Telegram вообще». */
  readonly calls: { method: string; token: string }[] = [];
  readonly answers: FakeTelegramAnswer[] = [];
  readonly edits: FakeTelegramEdit[] = [];
  readonly textEdits: FakeTelegramTextEdit[] = [];
  /** Последний успешный `setMyCommands`. */
  readonly commands: { command: string; description: string }[] = [];

  private readonly server: ReturnType<typeof Bun.serve>;
  private readonly bots = new Map<string, FakeTelegramBot>();
  private readonly faults: QueuedFault[] = [];
  private updates: TelegramUpdate[] = [];
  private nextUpdateId = 1;
  private readonly waiters = new Set<() => void>();

  constructor() {
    this.server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      // getUpdates держит запрос до своего таймаута: лимит простоя Bun в 10 с его оборвал бы.
      idleTimeout: 0,
      fetch: (request) => this.handle(request),
    });
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.server.port}`;
  }

  registerBot(token: string, options: { username?: string; firstName?: string } = {}): FakeTelegramBot {
    const id = Number(token.split(':')[0]);
    const bot = {
      token,
      id,
      username: options.username ?? `reflex_test_${id}_bot`,
      firstName: options.firstName ?? 'Рефлекс',
    };
    this.bots.set(token, bot);
    return bot;
  }

  /** Ставит обновление в очередь; `update_id` — по порядку, если не задан. */
  pushUpdate(update: Omit<TelegramUpdate, 'update_id'> & { update_id?: number }): TelegramUpdate {
    const full = { ...update, update_id: update.update_id ?? this.nextUpdateId } as TelegramUpdate;
    this.nextUpdateId = Math.max(this.nextUpdateId, full.update_id) + 1;
    this.updates.push(full);
    for (const wake of [...this.waiters]) wake();
    return full;
  }

  /** Следующий запрос (метода `method`, если задан) откажет так. Несколько вызовов — очередь. */
  failNext(fault: FakeTelegramFault, method?: string): void {
    this.faults.push({ fault, method: method ?? null });
  }

  /** Сколько отказов из `failNext` ещё не случилось. */
  get pendingFaults(): number {
    return this.faults.length;
  }

  /** Останавливает сервер, обрывая ждущие `getUpdates`. */
  async stop(): Promise<void> {
    for (const wake of [...this.waiters]) wake();
    await this.server.stop(true);
  }

  private async handle(request: Request): Promise<Response> {
    const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(new URL(request.url).pathname);
    if (!match) return apiError(404, DESCRIPTIONS[404]!);
    const token = decodeURIComponent(match[1]!);
    const method = match[2]!;
    this.calls.push({ method, token });

    const faultIndex = this.faults.findIndex((queued) => queued.method === null || queued.method === method);
    if (faultIndex >= 0) {
      const [{ fault }] = this.faults.splice(faultIndex, 1) as [QueuedFault];
      return this.faultResponse(fault);
    }

    const bot = this.bots.get(token);
    if (!bot) return apiError(401, DESCRIPTIONS[401]!);

    const params = await readParams(request);
    switch (method) {
      case 'getMe':
        return json(200, {
          ok: true,
          result: { id: bot.id, is_bot: true, first_name: bot.firstName, username: bot.username },
        });
      case 'getUpdates':
        return json(200, { ok: true, result: await this.takeUpdates(params, request.signal) });
      case 'sendMessage':
      case 'sendPhoto':
      case 'sendDocument':
        return this.send(method, token, params);
      case 'answerCallbackQuery':
        this.answers.push({ callbackQueryId: params.get('callback_query_id') ?? '', text: params.get('text') });
        return json(200, { ok: true, result: true });
      case 'editMessageReplyMarkup': {
        const markup = parseMarkup(params.get('reply_markup'));
        this.edits.push({
          chatId: params.get('chat_id') ?? '',
          messageId: Number(params.get('message_id')),
          buttons: markup.flat().length,
        });
        return json(200, { ok: true, result: true });
      }
      case 'editMessageText': {
        const chatId = params.get('chat_id');
        if (chatId === null) return apiError(400, 'Bad Request: chat_id is empty');
        const text = params.get('text') ?? '';
        this.textEdits.push({
          chatId,
          messageId: Number(params.get('message_id')),
          text,
          parseMode: params.get('parse_mode'),
        });
        return json(200, {
          ok: true,
          result: { message_id: Number(params.get('message_id')), date: Math.floor(Date.now() / 1000), text },
        });
      }
      case 'setMyCommands': {
        const raw = params.get('commands');
        const list = raw ? (JSON.parse(raw) as { command?: string; description?: string }[]) : [];
        this.commands.splice(
          0,
          this.commands.length,
          ...list.flatMap((item) =>
            item.command && item.description ? [{ command: item.command, description: item.description }] : [],
          ),
        );
        return json(200, { ok: true, result: true });
      }
      default:
        return apiError(404, DESCRIPTIONS[404]!);
    }
  }

  private faultResponse(fault: FakeTelegramFault): Response {
    if (fault === 'drop') return dropConnection();
    if ('retryAfter' in fault) {
      return apiError(429, `Too Many Requests: retry after ${fault.retryAfter}`, { retry_after: fault.retryAfter });
    }
    if ('migrateToChatId' in fault && fault.migrateToChatId !== undefined) {
      return apiError(400, fault.description ?? 'Bad Request: group chat was upgraded to a supergroup chat', {
        migrate_to_chat_id: fault.migrateToChatId,
      });
    }
    return apiError(fault.code, fault.description ?? DESCRIPTIONS[fault.code] ?? 'Error');
  }

  private async takeUpdates(params: Params, signal: AbortSignal): Promise<TelegramUpdate[]> {
    const offset = Number(params.get('offset') ?? 0);
    // Telegram забывает всё до offset: оно подтверждено.
    this.updates = this.updates.filter((update) => update.update_id >= offset);
    if (this.updates.length === 0) {
      const timeoutMs = Math.max(0, Number(params.get('timeout') ?? 0)) * 1000;
      await new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          this.waiters.delete(done);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        this.waiters.add(done);
        signal.addEventListener('abort', done);
      });
    }
    return this.updates.slice(0, 100);
  }

  private send(method: FakeTelegramSent['method'], token: string, params: Params): Response {
    const chatId = params.get('chat_id');
    if (chatId === null) return apiError(400, 'Bad Request: chat_id is empty');
    const fileField = method === 'sendPhoto' ? 'photo' : method === 'sendDocument' ? 'document' : null;
    const file = fileField ? params.file(fileField) : null;
    if (fileField && !file) return apiError(400, `Bad Request: there is no ${fileField} in the request`);
    this.sent.push({
      method,
      token,
      chatId,
      text: params.get(method === 'sendMessage' ? 'text' : 'caption') ?? '',
      parseMode: params.get('parse_mode'),
      file: file ? { name: file.name, mime: file.type, size: file.size } : null,
      button: buttonOf(parseMarkup(params.get('reply_markup'))),
      reply: parseReply(params.get('reply_markup')),
    });
    return json(200, { ok: true, result: { message_id: this.sent.length, date: Math.floor(Date.now() / 1000) } });
  }
}

interface Params {
  get(name: string): string | null;
  file(name: string): File | null;
}

/** Тело JSON или multipart-форма — два способа, которыми клиент передаёт параметры. */
async function readParams(request: Request): Promise<Params> {
  const type = request.headers.get('content-type') ?? '';
  if (type.startsWith('multipart/form-data')) {
    const form = await request.formData();
    return {
      get: (name) => {
        const value = form.get(name);
        return typeof value === 'string' ? value : null;
      },
      file: (name) => {
        const value = form.get(name);
        return value instanceof File ? value : null;
      },
    };
  }
  const text = await request.text();
  const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  return {
    get: (name) => {
      const value = body[name];
      if (value === undefined || value === null) return null;
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    },
    file: () => null,
  };
}

type Keyboard = { text: string; callback_data?: string }[][];

function parseMarkup(raw: string | null): Keyboard {
  if (raw === null) return [];
  const parsed = JSON.parse(raw) as { inline_keyboard?: Keyboard };
  return parsed.inline_keyboard ?? [];
}

function buttonOf(keyboard: Keyboard): FakeTelegramSent['button'] {
  const first = keyboard[0]?.[0];
  return first ? { text: first.text, data: first.callback_data ?? '' } : null;
}

function parseReply(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as { keyboard?: { text?: string }[][] };
    if (!parsed.keyboard) return null;
    const labels = parsed.keyboard.flat().flatMap((button) => (button.text ? [button.text] : []));
    return labels.length > 0 ? labels : null;
  } catch {
    return null;
  }
}

export async function startFakeTelegram(): Promise<FakeTelegram> {
  return new FakeTelegram();
}
