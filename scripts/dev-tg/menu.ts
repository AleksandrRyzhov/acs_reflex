/**
 * Меню, приглашение на задачу и разбор нажатий (ADR-0047, п. 3 и 6).
 * `callback_data` — id строки `pending_inputs`, не ключ сессии.
 * Постановка задачи пишет `tasks` со статусом `queued`; запуск — шаг 234.
 */
import { callbackTooLong } from './access';
import type { DevTgStore, PendingDraft, PendingRow } from './store';
import type { TgInlineButton } from './telegram';

export const LABEL_TASK = '🆕 Новая задача';
export const LABEL_SESSIONS = '🗂 Сессии';
export const LABEL_PROGRESS = '📊 Прогресс';
export const LABEL_STOP = '⛔ Стоп';
export const LABEL_CONTINUE = '▶️ Продолжить';
export const LABEL_YES = 'Да';
export const LABEL_NO = 'Нет';

export const REPLY_ROWS: string[][] = [
  [LABEL_TASK, LABEL_SESSIONS],
  [LABEL_PROGRESS, LABEL_STOP],
];

export const BOT_COMMANDS: { command: string; description: string }[] = [
  { command: 'new', description: 'Новая задача' },
  { command: 'sessions', description: 'Сессии' },
  { command: 'progress', description: 'Прогресс' },
  { command: 'stop', description: 'Стоп' },
];

/** Сколько живёт приглашение и кнопка подтверждения. */
export const INVITE_MS = 10 * 60 * 1000;

/** Кнопка под итогом: нажать можно в течение суток. */
export const CONTINUE_MS = 24 * 60 * 60 * 1000;

export const TEXT = {
  welcome: 'Мост на связи. Кнопки внизу: новая задача, сессии, прогресс, стоп.',
  askTask: 'Напишите задачу одним сообщением. Приглашение действует 10 минут.',
  askResume: 'Напишите, что сделать в этой сессии. Приглашение действует 10 минут.',
  needButton: 'Чтобы поставить задачу, нажмите «Новая задача».',
  expired: 'Приглашение истекло. Нажмите «Новая задача» ещё раз.',
  resumeExpired: 'Приглашение истекло. Нажмите «Продолжить» под итогом ещё раз.',
  continueExpired: 'Кнопка «Продолжить» устарела. Она действовала сутки.',
  noSession: 'Эту сессию продолжить нельзя.',
  stopAsk: 'Остановить текущую работу?',
  stopYes: 'Остановка подтверждена.',
  stopIdle: 'Сейчас ничего не выполняется.',
  retryYes: 'Повтор подтверждён.',
  rejected: 'Нельзя',
  redactFailed: 'Текст не принят.',
  noSessions: 'Сессий нет.',
  queued: (id: number) => `В очереди #${id}`,
  resumeAsk: (title: string) => `Продолжить «${title}»?`,
};

export type CommandName = 'task' | 'sessions' | 'progress' | 'stop' | 'hello';

export interface BridgeReply {
  text?: string;
  inline?: TgInlineButton[][];
  callbackId?: string;
  callbackNote?: string | null;
  progress?: boolean;
}

const BUTTONS: Record<string, CommandName> = {
  [LABEL_TASK]: 'task',
  [LABEL_SESSIONS]: 'sessions',
  [LABEL_PROGRESS]: 'progress',
  [LABEL_STOP]: 'stop',
};

const SLASH: Record<string, CommandName> = {
  new: 'task',
  sessions: 'sessions',
  progress: 'progress',
  stop: 'stop',
  start: 'hello',
  help: 'hello',
};

export function parseCommand(text: string): CommandName | null {
  const trimmed = text.trim();
  const button = BUTTONS[trimmed];
  if (button) return button;
  if (!trimmed.startsWith('/')) return null;
  const head = trimmed.split(/\s+/)[0] ?? '';
  const name = head.slice(1).split('@')[0]?.toLowerCase() ?? '';
  return SLASH[name] ?? null;
}

export function allocateInput(store: DevTgStore, draft: Omit<PendingDraft, 'token'>): string {
  const id = store.insertPending({ ...draft, token: temporaryToken() });
  const token = String(id);
  store.setPendingToken(id, token);
  return token;
}

export function inviteReply(store: DevTgStore, chatId: string, nowMs: number): BridgeReply | null {
  store.consumeOpen(chatId, 'task');
  allocateInput(store, {
    chatId,
    action: 'task',
    taskId: null,
    sessionId: null,
    expiresAt: new Date(nowMs + INVITE_MS).toISOString(),
  });
  store.insertOutbox(chatId, TEXT.askTask);
  return null;
}

export function textReply(
  store: DevTgStore,
  chatId: string,
  text: string | null,
  redactFailed: boolean,
  nowMs: number,
): BridgeReply | null {
  if (redactFailed || text === null) {
    store.audit('redact_failed', 'task text');
    store.insertOutbox(chatId, TEXT.redactFailed);
    return null;
  }
  const nowIso = new Date(nowMs).toISOString();
  const invite = latestInvite(store, chatId);
  if (!invite) {
    store.audit('command', 'text_ignored');
    store.insertOutbox(chatId, TEXT.needButton);
    return null;
  }
  if (invite.expiresAt && invite.expiresAt <= nowIso) {
    store.consumeInput(invite.id);
    store.audit('command', 'invite_expired');
    store.insertOutbox(chatId, invite.action === 'resume_text' ? TEXT.resumeExpired : TEXT.expired);
    return null;
  }
  if (invite.action === 'resume_text') {
    queueResume(store, chatId, invite, text);
    return null;
  }
  const id = store.insertQueuedTask({
    kind: 'claude',
    title: titleOf(text),
    body: text,
    sessionKey: null,
  });
  store.consumeInput(invite.id);
  store.audit('command', `queued id=${id}`);
  store.insertOutbox(chatId, TEXT.queued(id));
  return null;
}

export function stopReply(store: DevTgStore, chatId: string, nowMs: number): BridgeReply {
  const [yes, no] = confirmTokens(store, chatId, 'stop', nowMs);
  return {
    text: TEXT.stopAsk,
    inline: [[{ text: LABEL_YES, data: yes }, { text: LABEL_NO, data: no }]],
  };
}

export function callbackReply(
  store: DevTgStore,
  chatId: string,
  callbackId: string,
  data: string,
  nowMs: number,
): BridgeReply {
  if (callbackTooLong(data)) {
    store.audit('callback_rejected', 'long');
    return { callbackId, callbackNote: TEXT.rejected };
  }
  const row = store.findPending(data);
  const nowIso = new Date(nowMs).toISOString();
  if (!row || row.chatId !== chatId) {
    store.audit('callback_rejected', 'foreign');
    return { callbackId, callbackNote: TEXT.rejected };
  }
  if (row.consumedAt) {
    store.audit('callback_rejected', 'foreign');
    return { callbackId, callbackNote: TEXT.rejected };
  }
  if (row.expiresAt !== null && row.expiresAt <= nowIso) {
    if (row.action === 'continue') {
      store.audit('callback_rejected', 'expired');
      store.insertOutbox(chatId, TEXT.continueExpired);
      return { callbackId, callbackNote: TEXT.continueExpired };
    }
    store.audit('callback_rejected', 'foreign');
    return { callbackId, callbackNote: TEXT.rejected };
  }

  if (row.action === 'dismiss') {
    store.consumeInput(row.id);
    store.audit('command', 'dismiss');
    return { callbackId, callbackNote: null };
  }
  if (row.action === 'stop') {
    store.consumeInput(row.id);
    store.audit('command', 'stop_confirmed');
    const running = store.listTasks().some((task) => task.status === 'running');
    store.insertOutbox(chatId, running ? TEXT.stopYes : TEXT.stopIdle);
    return { callbackId, callbackNote: null };
  }
  if (row.action === 'retry') {
    store.consumeInput(row.id);
    store.audit('command', 'retry_confirmed');
    store.insertOutbox(chatId, TEXT.retryYes);
    return { callbackId, callbackNote: null };
  }
  if (row.action === 'continue') {
    const session = row.sessionId === null ? null : store.sessionById(row.sessionId);
    if (!session?.sessionKey) {
      store.audit('callback_rejected', 'foreign');
      return { callbackId, callbackNote: TEXT.rejected };
    }
    store.consumeOpen(chatId, 'task');
    store.consumeOpen(chatId, 'resume_text');
    allocateInput(store, {
      chatId,
      action: 'resume_text',
      taskId: null,
      sessionId: session.id,
      expiresAt: new Date(nowMs + INVITE_MS).toISOString(),
    });
    store.audit('command', 'continue');
    store.insertOutbox(chatId, TEXT.askResume);
    return { callbackId, callbackNote: null };
  }
  if (row.action === 'resume_ask') {
    store.consumeInput(row.id);
    const session = row.sessionId === null ? null : store.sessionById(row.sessionId);
    if (!session) {
      store.audit('callback_rejected', 'foreign');
      return { callbackId, callbackNote: TEXT.rejected };
    }
    const [yes, no] = confirmTokens(store, chatId, 'resume', nowMs, session.id);
    store.audit('command', 'resume_ask');
    return {
      callbackId,
      callbackNote: null,
      text: TEXT.resumeAsk(clip(session.title, 40)),
      inline: [[{ text: LABEL_YES, data: yes }, { text: LABEL_NO, data: no }]],
    };
  }
  if (row.action === 'resume') {
    store.consumeInput(row.id);
    const session = row.sessionId === null ? null : store.sessionById(row.sessionId);
    if (!session) {
      store.audit('callback_rejected', 'foreign');
      return { callbackId, callbackNote: TEXT.rejected };
    }
    const id = store.insertQueuedTask({
      kind: 'resume',
      title: `Продолжить: ${clip(session.title, 80)}`,
      body: session.title,
      sessionKey: session.sessionKey,
    });
    store.audit('command', `resume id=${id}`);
    store.insertOutbox(chatId, TEXT.queued(id));
    return { callbackId, callbackNote: null };
  }

  store.audit('callback_rejected', 'foreign');
  return { callbackId, callbackNote: TEXT.rejected };
}

function latestInvite(store: DevTgStore, chatId: string): PendingRow | null {
  const task = store.openInput(chatId, 'task');
  const resume = store.openInput(chatId, 'resume_text');
  if (!task) return resume;
  if (!resume) return task;
  return resume.id > task.id ? resume : task;
}

function queueResume(store: DevTgStore, chatId: string, invite: PendingRow, text: string): void {
  const session = invite.sessionId === null ? null : store.sessionById(invite.sessionId);
  store.consumeInput(invite.id);
  if (!session?.sessionKey) {
    store.audit('command', 'resume_rejected');
    store.insertOutbox(chatId, TEXT.noSession);
    return;
  }
  const id = store.insertQueuedTask({
    kind: 'resume',
    title: titleOf(text),
    body: text,
    sessionKey: session.sessionKey,
  });
  store.audit('command', `resume id=${id}`);
  store.insertOutbox(chatId, TEXT.queued(id));
}

function confirmTokens(
  store: DevTgStore,
  chatId: string,
  action: 'stop' | 'resume' | 'retry',
  nowMs: number,
  sessionId: number | null = null,
): [string, string] {
  const expiresAt = new Date(nowMs + INVITE_MS).toISOString();
  const yes = allocateInput(store, { chatId, action, taskId: null, sessionId, expiresAt });
  const no = allocateInput(store, { chatId, action: 'dismiss', taskId: null, sessionId: null, expiresAt });
  return [yes, no];
}

function temporaryToken(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return `tmp-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function titleOf(text: string): string {
  const line = text.split('\n').find((item) => item.trim())?.trim() ?? 'без заголовка';
  return clip(line, 120);
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}
