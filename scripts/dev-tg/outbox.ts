/**
 * Исходящая очередь (ADR-0047, п. 2): порядок по id, повтор без срока давности,
 * 429 ждёт retry_after, 400 разметки уходит текстом, длиннее двух частей — файлом.
 * 400 `chat not found` повторяется, как 403: разработчик мог ещё не нажать Start.
 * Прочий 400, который не лечится простым текстом, помечает строку failed и не держит очередь.
 * 401 и 403 тоже повторяются: токен могут починить, бота — запустить.
 * У последней части итога (у первой, если итог ушёл файлом) — кнопка «Продолжить»,
 * если у сессии есть ключ. Остальные сообщения очереди несут постоянную клавиатуру.
 */
import { markdownToHtml, splitForHtml } from './format';
import {
  CONTINUE_MS,
  LABEL_CONTINUE,
  LABEL_NO,
  LABEL_RETRY,
  LABEL_YES,
  REPLY_ROWS,
  allocateInput,
  editorTaskId,
  retryTaskIds,
} from './menu';
import { RedactError, redactText } from './redact';
import { type DevTgStore, type OutboxRow, type SessionDraft } from './store';
import { DevTelegram, DevTelegramError, type TgMarkup } from './telegram';

export interface OutgoingNotice {
  chatId: string;
  text: string;
  envFile: string;
  /** null — служебное сообщение демона, в sessions не пишется. */
  session: Omit<SessionDraft, 'title'> | null;
}

export interface SenderOptions {
  store: DevTgStore;
  telegram: DevTelegram;
  signal: AbortSignal;
  retryBaseMs: number;
  retryMaxMs: number;
  pollMs: number;
}

const FILE_CAPTION = 'Полный текст во вложении';
const LOSS_PREFIX = 'Не доставлено #';

class PermanentSendError extends Error {
  constructor(readonly reason: string) {
    super('permanent');
    this.name = 'PermanentSendError';
  }
}

function titleOf(text: string): string {
  const line = text.split('\n').find((item) => item.trim())?.trim() ?? 'без заголовка';
  return line.length > 120 ? line.slice(0, 120) : line;
}

/** Очистка и запись. Ошибка очистки — строка в audit и исключение, outbox не пополняется. */
export function enqueueOutgoing(store: DevTgStore, notice: OutgoingNotice): void {
  let clean: string;
  try {
    clean = redactText(notice.text, notice.envFile);
  } catch (error) {
    const detail = error instanceof RedactError ? error.message : 'redact failed';
    store.audit('redact_failed', detail);
    throw error instanceof RedactError ? error : new RedactError('redact failed');
  }
  const body = clean.trim();
  if (!body) return;
  store.transaction(() => {
    const sessionId = notice.session ? store.insertSession({ ...notice.session, title: titleOf(body) }) : null;
    store.insertOutbox(notice.chatId, body, sessionId);
  });
}

function backoffMs(attempt: number, baseMs: number, maxMs: number): number {
  const growth = Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 16));
  const jitter = Math.floor(Math.random() * growth * 0.25);
  return growth + jitter;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || ms <= 0) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function sendChunk(
  telegram: DevTelegram,
  chatId: string,
  chunk: string,
  signal: AbortSignal,
  markup: TgMarkup,
): Promise<void> {
  try {
    await telegram.sendMessage(chatId, markdownToHtml(chunk), true, signal, markup);
  } catch (error) {
    if (error instanceof DevTelegramError && error.markup) {
      try {
        await telegram.sendMessage(chatId, chunk, false, signal, markup);
        return;
      } catch (plain) {
        throw permanentIfRejected(plain, true);
      }
    }
    throw permanentIfRejected(error, false);
  }
}

function replyKeyboard(): TgMarkup {
  return { reply: REPLY_ROWS };
}

function messageMarkup(store: DevTgStore, row: OutboxRow): TgMarkup {
  const editor = editorMarkup(store, row);
  if (editor) return editor;
  const retry = retryMarkup(store, row);
  if (retry) return retry;
  return continueMarkup(store, row);
}

function editorMarkup(store: DevTgStore, row: OutboxRow): TgMarkup | null {
  const taskId = editorTaskId(row.body);
  if (taskId === null) return null;
  const task = store.taskById(taskId);
  if (!task || task.status !== 'queued') return null;
  const yes = store.openForTask(row.chatId, 'vscode_yes', taskId);
  const no = store.openForTask(row.chatId, 'vscode_no', taskId);
  if (!yes || !no) return null;
  return {
    inline: [
      [
        { text: LABEL_YES, data: yes.token },
        { text: LABEL_NO, data: no.token },
      ],
    ],
  };
}

function retryMarkup(store: DevTgStore, row: OutboxRow): TgMarkup | null {
  const ids = retryTaskIds(row.body);
  if (ids.length === 0) return null;
  const buttons: { text: string; data: string }[] = [];
  for (const taskId of ids) {
    const token = retryToken(store, row, taskId);
    if (!token) continue;
    buttons.push({
      text: ids.length === 1 ? LABEL_RETRY : `${LABEL_RETRY} #${taskId}`,
      data: token,
    });
  }
  if (buttons.length === 0) return null;
  return { inline: buttons.map((button) => [button]) };
}

/** Один токен на сообщение и задачу: повторная отправка не создаёт вторую кнопку. */
function retryToken(store: DevTgStore, row: OutboxRow, taskId: number): string | null {
  const task = store.taskById(taskId);
  if (!task || task.status !== 'interrupted') return null;
  const key = `outbox_retry_${row.id}_${taskId}`;
  const saved = store.getKv(key);
  if (saved) {
    const pending = store.findPending(saved);
    if (!pending || pending.consumedAt) return null;
    return saved;
  }
  const token = allocateInput(store, {
    chatId: row.chatId,
    action: 'retry',
    taskId,
    sessionId: null,
    expiresAt: new Date(Date.now() + CONTINUE_MS).toISOString(),
  });
  store.setKv(key, token);
  return token;
}

/** Токен кнопки живёт сутки и при повторе той же части не создаётся заново. */
function continueMarkup(store: DevTgStore, row: OutboxRow): TgMarkup {
  if (row.sessionId === null) return replyKeyboard();
  const session = store.sessionById(row.sessionId);
  if (!session?.sessionKey) return replyKeyboard();
  const key = `outbox_continue_${row.id}`;
  const saved = store.getKv(key);
  if (saved && store.findPending(saved)) return { inline: [[{ text: LABEL_CONTINUE, data: saved }]] };
  const token = allocateInput(store, {
    chatId: row.chatId,
    action: 'continue',
    taskId: null,
    sessionId: session.id,
    expiresAt: new Date(Date.now() + CONTINUE_MS).toISOString(),
  });
  store.setKv(key, token);
  return { inline: [[{ text: LABEL_CONTINUE, data: token }]] };
}

async function deliverRow(store: DevTgStore, telegram: DevTelegram, row: OutboxRow, signal: AbortSignal): Promise<void> {
  const chunks = splitForHtml(row.body);
  if (chunks.length === 0) {
    store.markSent(row.id);
    return;
  }
  const long = chunks.length > 2;
  const total = long ? 2 : chunks.length;
  if (row.sentParts >= total) {
    store.markSent(row.id);
    return;
  }
  let part = row.sentParts;
  while (part < total) {
    if (signal.aborted) return;
    // Файл — кнопка на первой части. Иначе — на последней. Без кнопки остаётся клавиатура.
    const withButton = long ? part === 0 : part === total - 1;
    if (long && part === 1) {
      try {
        await telegram.sendDocument(row.chatId, `itog-${row.id}.md`, row.body, FILE_CAPTION, signal);
      } catch (error) {
        throw permanentIfRejected(error, true);
      }
    } else {
      const chunk = chunks[part];
      if (chunk === undefined) throw new DevTelegramError('sendMessage', 'api', null);
      await sendChunk(telegram, row.chatId, chunk, signal, withButton ? messageMarkup(store, row) : replyKeyboard());
    }
    part += 1;
    store.setSentParts(row.id, part);
  }
  store.markSent(row.id);
}

function isChatNotFound(error: unknown): boolean {
  return error instanceof DevTelegramError && error.status === 400 && /chat not found/i.test(error.description);
}

function permanentIfRejected(error: unknown, any400: boolean): unknown {
  if (error instanceof PermanentSendError) return error;
  if (isChatNotFound(error)) return error;
  if (error instanceof DevTelegramError && error.status === 400 && (any400 || !error.markup)) {
    return new PermanentSendError(safeReason(error));
  }
  return error;
}

function safeReason(error: DevTelegramError): string {
  const description = error.description.replace(/\d{5,}:[A-Za-z0-9_-]{35}/g, '[скрыто]').replace(/\s+/g, ' ').trim();
  const clipped = description.length > 160 ? description.slice(0, 160) : description;
  return `${error.status ?? 'api'}${clipped ? ` ${clipped}` : ''}`;
}

function quarantine(store: DevTgStore, row: OutboxRow, reason: string): void {
  const clipped = reason.replace(/\s+/g, ' ').trim().slice(0, 180);
  const notice = `${LOSS_PREFIX}${row.id}: ${clipped}`;
  store.transaction(() => {
    store.markFailed(row.id, clipped);
    store.audit('outbox_failed', `id=${row.id} ${clipped}`);
    if (row.body.startsWith(LOSS_PREFIX)) return;
    if (store.outboxStatus(notice) !== null) return;
    store.insertOutbox(row.chatId, notice);
  });
}

export function startOutboxSender(options: SenderOptions): { done: Promise<void> } {
  return { done: loop(options) };
}

async function loop(options: SenderOptions): Promise<void> {
  const { store, telegram, signal } = options;
  let failures = 0;
  while (!signal.aborted) {
    let row: OutboxRow | null = null;
    try {
      row = store.nextPending();
      if (!row) {
        failures = 0;
        await sleep(options.pollMs, signal);
        continue;
      }
      await deliverRow(store, telegram, row, signal);
      failures = 0;
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof PermanentSendError && row) {
        quarantine(store, row, error.reason);
        failures = 0;
        console.error(`dev-tg: outbox ${row.id} rejected`);
        continue;
      }
      failures += 1;
      // В журнал — только свой текст: сообщение fetch может содержать URL с токеном.
      console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: send failed');
      const wait =
        error instanceof DevTelegramError && error.retryAfterSeconds !== null
          ? error.retryAfterSeconds * 1000
          : backoffMs(failures, options.retryBaseMs, options.retryMaxMs);
      await sleep(wait, signal);
    }
  }
}
