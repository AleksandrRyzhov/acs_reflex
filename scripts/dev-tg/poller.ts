/**
 * Вход моста (ADR-0047, п. 3): long polling, смещение из базы.
 * Смещение и действие — одна транзакция, повтор того же update задачу не удваивает.
 * При старте уже ожидающие обновления отбрасываются. 401 останавливает опрос,
 * 409 — пауза и одна строка в журнал, прочий сбой — пауза с разбросом.
 */
import { inspect } from './access';
import {
  BOT_COMMANDS,
  REPLY_ROWS,
  TEXT,
  type BridgeReply,
  callbackReply,
  inviteReply,
  parseCommand,
  stopReply,
  textReply,
} from './menu';
import { redactText } from './redact';
import type { DevTgStore } from './store';
import { DevTelegram, DevTelegramError, type TgMarkup, type TgUpdate } from './telegram';
import { markdownToHtml } from './format';
import { killTree } from './runner';
import { collectProgress, publishProgress, sessionsReply } from './views';

export interface PollerOptions {
  store: DevTgStore;
  telegram: DevTelegram;
  chatId: string;
  signal: AbortSignal;
  envFile: string;
  progressFile: string;
  cloneDir: string;
  retryBaseMs: number;
  retryMaxMs: number;
  conflictMs: number;
  updatesTimeoutSeconds: number;
  /** false — хвост уже сброшен снаружи, повторно не выбрасывать. */
  discardOnStart?: boolean;
  now?: () => number;
  /** 401: опрос дальше не идёт. Демон по этому зову останавливает процесс. */
  onStop?: (reason: 'unauthorized') => void;
}

interface PreparedText {
  redactFailed: boolean;
  clean: string | null;
}

export function startPoller(options: PollerOptions): { done: Promise<void> } {
  return { done: run(options) };
}

async function run(options: PollerOptions): Promise<void> {
  if (options.discardOnStart !== false) {
    const skipped = await discardStartupUpdates(options);
    if (skipped < 0) return;
  }
  try {
    await options.telegram.setMyCommands(BOT_COMMANDS, options.signal);
  } catch (error) {
    if (options.signal.aborted) return;
    if (isUnauthorized(error)) {
      unauthorized(options);
      return;
    }
    console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: setMyCommands failed');
  }
  await poll(options);
}

/**
 * Уже лежащие обновления подтверждаются и не выполняются.
 * Возвращает, сколько их было. `-1` — опрос остановился (401 или обрыв).
 * Пакет короче 100 — хвост кончился, лишний пустой запрос не делаем: он съел бы новое сообщение.
 */
export async function discardStartupUpdates(options: PollerOptions): Promise<number> {
  let failures = 0;
  let conflictLogged = false;
  let total = 0;
  while (!options.signal.aborted) {
    try {
      const updates = await options.telegram.getUpdates(options.store.offset(), 0, options.signal);
      if (updates.length > 0) {
        const next = updates[updates.length - 1]!.update_id + 1;
        options.store.transaction(() => {
          if (next > options.store.offset()) options.store.setOffset(next);
        });
        total += updates.length;
      }
      if (updates.length < 100) {
        if (total > 0) options.store.audit('startup_discard', `count=${total}`);
        return total;
      }
    } catch (error) {
      if (options.signal.aborted) return -1;
      if (isUnauthorized(error)) {
        unauthorized(options);
        return -1;
      }
      if (isConflict(error)) {
        conflictLogged = logConflict(options.store, conflictLogged);
        await sleep(jittered(options.conflictMs), options.signal);
        continue;
      }
      failures += 1;
      console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: poll failed');
      await sleep(backoffMs(failures, options.retryBaseMs, options.retryMaxMs), options.signal);
    }
  }
  return -1;
}

async function poll(options: PollerOptions): Promise<void> {
  let failures = 0;
  let conflictLogged = false;
  while (!options.signal.aborted) {
    let updates: TgUpdate[];
    try {
      updates = await options.telegram.getUpdates(
        options.store.offset(),
        options.updatesTimeoutSeconds,
        options.signal,
      );
      failures = 0;
      conflictLogged = false;
    } catch (error) {
      if (options.signal.aborted) return;
      if (isUnauthorized(error)) {
        unauthorized(options);
        return;
      }
      if (isConflict(error)) {
        conflictLogged = logConflict(options.store, conflictLogged);
        await sleep(jittered(options.conflictMs), options.signal);
        continue;
      }
      failures += 1;
      console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: poll failed');
      await sleep(backoffMs(failures, options.retryBaseMs, options.retryMaxMs), options.signal);
      continue;
    }

    for (const update of updates) {
      if (options.signal.aborted) return;
      let reply: BridgeReply | null;
      try {
        reply = commitUpdate(options, update);
      } catch (error) {
        if (options.signal.aborted) return;
        console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: update failed');
        failures += 1;
        await sleep(backoffMs(failures, options.retryBaseMs, options.retryMaxMs), options.signal);
        break;
      }
      try {
        await deliver(options, reply);
      } catch (error) {
        if (options.signal.aborted) return;
        console.error(error instanceof DevTelegramError ? `dev-tg: ${error.message}` : 'dev-tg: reply failed');
      }
    }
  }
}

function commitUpdate(options: PollerOptions, update: TgUpdate): BridgeReply | null {
  if (update.update_id < options.store.offset()) return null;
  const nowMs = options.now?.() ?? Date.now();
  const prepared = prepareText(options, update);
  return options.store.transaction(() => {
    if (update.update_id < options.store.offset()) return null;
    const reply = apply(options, update, prepared, nowMs);
    options.store.setOffset(update.update_id + 1);
    return reply;
  });
}

function prepareText(options: PollerOptions, update: TgUpdate): PreparedText {
  const incoming = inspect(update, options.chatId);
  if (incoming.kind !== 'text' || parseCommand(incoming.text)) return { redactFailed: false, clean: null };
  try {
    return { redactFailed: false, clean: redactText(incoming.text, options.envFile) };
  } catch {
    return { redactFailed: true, clean: null };
  }
}

function apply(options: PollerOptions, update: TgUpdate, prepared: PreparedText, nowMs: number): BridgeReply | null {
  const incoming = inspect(update, options.chatId);
  if (incoming.kind === 'drop') {
    options.store.bumpForeign();
    return null;
  }
  if (incoming.kind === 'none') return null;
  if (incoming.kind === 'callback') {
    return callbackReply(options.store, options.chatId, incoming.callbackId, incoming.data, nowMs);
  }
  const command = parseCommand(incoming.text);
  if (!command) return textReply(options.store, options.chatId, prepared.clean, prepared.redactFailed, nowMs);
  options.store.audit('command', command);
  if (command === 'hello') return { text: TEXT.welcome };
  if (command === 'task') return inviteReply(options.store, options.chatId, nowMs);
  if (command === 'stop') return stopReply(options.store, options.chatId, nowMs);
  if (command === 'sessions') return sessionsReply(options.store, options.chatId, nowMs);
  return { progress: true };
}

async function deliver(options: PollerOptions, reply: BridgeReply | null): Promise<void> {
  if (!reply) return;
  if (reply.killPids) {
    for (const pid of reply.killPids) await killTree(pid);
  }
  const { telegram, signal, chatId } = options;
  if (reply.callbackId) {
    await telegram.answerCallbackQuery(reply.callbackId, reply.callbackNote ?? null, signal);
  }
  if (reply.progress) {
    const nowMs = options.now?.() ?? Date.now();
    await publishProgress({
      store: options.store,
      telegram,
      chatId,
      text: collectProgress(options.store, options.progressFile, options.cloneDir, nowMs),
      nowMs,
      signal,
    });
  }
  if (reply.text) {
    const markup: TgMarkup = reply.inline ? { inline: reply.inline } : { reply: REPLY_ROWS };
    await telegram.sendMessage(chatId, markdownToHtml(reply.text), true, signal, markup);
  }
}

function unauthorized(options: PollerOptions): void {
  console.error('dev-tg: getUpdates unauthorized, polling stopped');
  options.store.audit('poll_unauthorized', '401');
  options.onStop?.('unauthorized');
}

function logConflict(store: DevTgStore, already: boolean): boolean {
  if (already) return true;
  console.error('dev-tg: getUpdates 409, pausing');
  store.audit('poll_conflict', '409');
  return true;
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof DevTelegramError && error.status === 401;
}

function isConflict(error: unknown): boolean {
  return error instanceof DevTelegramError && error.status === 409;
}

function backoffMs(attempt: number, baseMs: number, maxMs: number): number {
  const growth = Math.min(maxMs, baseMs * 2 ** Math.min(attempt - 1, 16));
  return jittered(growth);
}

function jittered(ms: number): number {
  return ms + Math.floor(Math.random() * ms * 0.25);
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
