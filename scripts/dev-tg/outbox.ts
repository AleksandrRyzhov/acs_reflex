/**
 * Исходящая очередь (ADR-0047, п. 2): порядок по id, повтор без срока давности,
 * 429 ждёт retry_after, 400 разметки уходит текстом, длиннее двух частей — файлом.
 */
import { markdownToHtml, splitIntoChunks } from './format';
import { RedactError, redactText } from './redact';
import { type DevTgStore, type OutboxRow, type SessionDraft } from './store';
import { DevTelegram, DevTelegramError } from './telegram';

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
    store.insertOutbox(notice.chatId, body);
    if (notice.session) {
      store.insertSession({ ...notice.session, title: titleOf(body) });
    }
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

async function sendChunk(telegram: DevTelegram, chatId: string, chunk: string, signal: AbortSignal): Promise<void> {
  try {
    await telegram.sendMessage(chatId, markdownToHtml(chunk), true, signal);
  } catch (error) {
    if (error instanceof DevTelegramError && error.markup) {
      await telegram.sendMessage(chatId, chunk, false, signal);
      return;
    }
    throw error;
  }
}

async function deliverRow(store: DevTgStore, telegram: DevTelegram, row: OutboxRow, signal: AbortSignal): Promise<void> {
  const chunks = splitIntoChunks(row.body);
  const long = chunks.length > 2;
  const total = long ? 2 : chunks.length;
  if (row.sentParts >= total) {
    store.markSent(row.id);
    return;
  }
  let part = row.sentParts;
  while (part < total) {
    if (signal.aborted) return;
    if (long && part === 1) {
      await telegram.sendDocument(row.chatId, `itog-${row.id}.md`, row.body, FILE_CAPTION, signal);
    } else {
      const chunk = chunks[part];
      if (chunk === undefined) throw new DevTelegramError('sendMessage', 'api', null);
      await sendChunk(telegram, row.chatId, chunk, signal);
    }
    part += 1;
    store.setSentParts(row.id, part);
  }
  store.markSent(row.id);
}

export function startOutboxSender(options: SenderOptions): { done: Promise<void> } {
  return { done: loop(options) };
}

async function loop(options: SenderOptions): Promise<void> {
  const { store, telegram, signal } = options;
  let failures = 0;
  while (!signal.aborted) {
    try {
      const row = store.nextPending();
      if (!row) {
        failures = 0;
        await sleep(options.pollMs, signal);
        continue;
      }
      await deliverRow(store, telegram, row, signal);
      failures = 0;
    } catch (error) {
      if (signal.aborted) break;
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
