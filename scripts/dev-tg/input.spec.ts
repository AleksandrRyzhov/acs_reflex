import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../packages/server/src/testing/fake-telegram';
import { splitForHtml } from './format';
import { CONTINUE_MS, LABEL_CONTINUE, REPLY_ROWS } from './menu';
import { enqueueOutgoing, startOutboxSender } from './outbox';
import { startPoller, type PollerOptions } from './poller';
import { openStore, type DevTgStore } from './store';
import { DevTelegram } from './telegram';
import { collectProgress, publishProgress } from './views';

interface Harness {
  dir: string;
  envFile: string;
  progressFile: string;
  fake: FakeTelegram;
  token: string;
  chatId: string;
  store: DevTgStore;
  controller: AbortController | null;
  pollAbort: AbortController | null;
  sender: Promise<void> | null;
  poller: Promise<void> | null;
}

let h!: Harness;
let ready = false;

async function setup(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'dev-tg-in-'));
  const envFile = join(dir, '.env');
  const progressFile = join(dir, 'PROGRESS.md');
  await Bun.write(envFile, '');
  await Bun.write(progressFile, '- [ ] черновик\n');
  const fake = await startFakeTelegram();
  const token = fakeBotToken(88002);
  fake.registerBot(token);
  h = {
    dir,
    envFile,
    progressFile,
    fake,
    token,
    chatId: '4242',
    store: openStore(join(dir, 'state.db')),
    controller: null,
    pollAbort: null,
    sender: null,
    poller: null,
  };
  ready = true;
}

async function teardown(): Promise<void> {
  if (!ready) return;
  ready = false;
  h.controller?.abort();
  h.pollAbort?.abort();
  if (h.poller) await h.poller;
  if (h.sender) await h.sender;
  h.store.close();
  await h.fake.stop();
  try {
    await rm(h.dir, { recursive: true, force: true });
  } catch {
    await Bun.sleep(200);
    await rm(h.dir, { recursive: true, force: true });
  }
}

function pollerOptions(signal: AbortSignal): PollerOptions {
  return {
    store: h.store,
    telegram: new DevTelegram({ token: h.token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 }),
    chatId: h.chatId,
    signal,
    envFile: h.envFile,
    progressFile: h.progressFile,
    cloneDir: h.dir,
    retryBaseMs: 30,
    retryMaxMs: 60,
    conflictMs: 40,
    updatesTimeoutSeconds: 1,
  };
}

function start(): void {
  const controller = new AbortController();
  const pollAbort = new AbortController();
  h.controller = controller;
  h.pollAbort = pollAbort;
  h.sender = startOutboxSender({
    store: h.store,
    telegram: new DevTelegram({ token: h.token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 }),
    signal: controller.signal,
    retryBaseMs: 30,
    retryMaxMs: 60,
    pollMs: 15,
  }).done;
  h.poller = startPoller(pollerOptions(AbortSignal.any([controller.signal, pollAbort.signal]))).done;
}

async function restartPoller(): Promise<void> {
  h.pollAbort?.abort();
  if (h.poller) await h.poller;
  const pollAbort = new AbortController();
  h.pollAbort = pollAbort;
  h.poller = startPoller(pollerOptions(AbortSignal.any([h.controller!.signal, pollAbort.signal]))).done;
}

async function untilPolling(): Promise<void> {
  await waitFor(() => h.fake.calls.filter((call) => call.method === 'getUpdates').length >= 2);
}

function invite(expiresAt: string, chatId = h.chatId): void {
  h.store.insertPending({
    chatId,
    token: `invite-${chatId}-${expiresAt}`,
    action: 'task',
    taskId: null,
    sessionId: null,
    expiresAt,
  });
}

function textUpdate(
  text: string,
  fromId: number,
  chatId: number,
  type: 'private' | 'group' = 'private',
  updateId?: number,
): number {
  const update = h.fake.pushUpdate({
    ...(updateId !== undefined ? { update_id: updateId } : {}),
    message: {
      message_id: 1,
      date: 1,
      chat: { id: chatId, type },
      from: { id: fromId, is_bot: false, first_name: 'Dev' },
      text,
    },
  });
  return update.update_id;
}

function callbackUpdate(data: string, fromId = 4242, chatId = 4242): void {
  h.fake.pushUpdate({
    callback_query: {
      id: `cb-${data.slice(0, 12)}-${h.fake.calls.length}`,
      from: { id: fromId, is_bot: false, first_name: 'Dev' },
      data,
      message: { message_id: 1, date: 1, chat: { id: chatId, type: 'private' } },
    },
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out');
    await Bun.sleep(15);
  }
}

beforeEach(async () => {
  await setup();
});

afterEach(async () => {
  await teardown();
});

it('чужой from.id — без ответа и без задачи', async () => {
  start();
  await untilPolling();
  const phrase = 'чужой-текст-from';
  textUpdate(phrase, 999, 4242);
  await waitFor(() => h.store.foreignCount() >= 1);
  expect(h.store.listTasks()).toEqual([]);
  expect(h.fake.sent).toEqual([]);
  expect(h.fake.answers).toEqual([]);
  expect(h.store.auditLines().join('\n')).not.toContain(phrase);
  expect(h.store.outboxBodies().join('\n')).not.toContain(phrase);
});

it('чужой chat.id', async () => {
  start();
  await untilPolling();
  const phrase = 'чужой-текст-chat';
  textUpdate(phrase, 4242, 555);
  await waitFor(() => h.store.foreignCount() >= 1);
  expect(h.store.listTasks()).toEqual([]);
  expect(h.fake.sent).toEqual([]);
  expect(h.store.auditLines().join('\n')).not.toContain(phrase);
});

it('группа', async () => {
  start();
  await untilPolling();
  const phrase = 'текст-из-группы';
  textUpdate(phrase, 4242, 4242, 'group');
  await waitFor(() => h.store.foreignCount() >= 1);
  expect(h.store.listTasks()).toEqual([]);
  expect(h.fake.sent).toEqual([]);
  expect(h.store.auditLines().join('\n')).not.toContain(phrase);
});

it('текст без приглашения не становится задачей', async () => {
  start();
  await untilPolling();
  textUpdate('сделай кнопку', 4242, 4242);
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('Чтобы поставить задачу')));
  expect(h.store.listTasks()).toEqual([]);
  expect(h.store.auditLines().join('\n')).toContain('text_ignored');
  const hint = h.fake.sent.find((message) => message.text.includes('Чтобы поставить задачу'));
  expect(hint?.reply).toEqual(['🆕 Новая задача', '🗂 Сессии', '📊 Прогресс', '⛔ Стоп']);
});

it('приглашение истекло', async () => {
  start();
  await untilPolling();
  invite(new Date(Date.now() - 60_000).toISOString());
  textUpdate('поздняя задача', 4242, 4242);
  await waitFor(
    () =>
      h.store.auditLines().some((line) => line.includes('invite_expired')) &&
      h.fake.sent.some((message) => message.text.includes('истекло')),
  );
  expect(h.store.listTasks()).toEqual([]);
  expect(h.fake.sent.some((message) => message.text.includes('истекло'))).toBe(true);
});

it('повтор обновления после падения не удваивает задачу', async () => {
  start();
  await untilPolling();
  invite(new Date(Date.now() + 60_000).toISOString());
  const id = textUpdate('ОДНА-ЗАДАЧА', 4242, 4242, 'private', 10);
  textUpdate('ОДНА-ЗАДАЧА', 4242, 4242, 'private', id);
  const polls = () => h.fake.calls.filter((call) => call.method === 'getUpdates').length;
  const afterPush = polls();
  await waitFor(() => h.store.offset() > id && polls() > afterPush && h.store.listTasks().length === 1);
  expect(h.store.listTasks()).toHaveLength(1);
  expect(h.store.listTasks()[0]?.kind).toBe('claude');
  expect(h.store.listTasks()[0]?.status).toBe('queued');
  expect(h.store.listTasks()[0]?.body).toBe('ОДНА-ЗАДАЧА');
  expect(h.store.auditLines().filter((line) => line.includes('queued id='))).toHaveLength(1);
  expect(h.store.outboxBodies().filter((body) => body.startsWith('В очереди'))).toHaveLength(1);
  expect(h.store.outboxBodies().some((body) => body.includes('Чтобы поставить'))).toBe(false);

  const beforeRestart = polls();
  await restartPoller();
  textUpdate('ОДНА-ЗАДАЧА', 4242, 4242, 'private', id);
  await waitFor(() => polls() >= beforeRestart + 2);
  expect(h.store.listTasks()).toHaveLength(1);
  expect(h.store.auditLines().filter((line) => line.includes('queued id='))).toHaveLength(1);
  expect(h.store.outboxBodies().some((body) => body.includes('Чтобы поставить'))).toBe(false);
});

it('кнопка чужой записи отклонена', async () => {
  start();
  await untilPolling();
  h.store.insertSession({
    source: 'manual',
    sessionKey: 'secret-session',
    transcriptPath: null,
    title: 'Чужая сессия',
    inputTokens: 1,
    outputTokens: 1,
  });
  const sessionId = h.store.listSessionViews()[0]?.id;
  if (sessionId === undefined) throw new Error('session was not stored');
  h.store.insertPending({
    chatId: '999',
    token: '55',
    action: 'resume',
    taskId: null,
    sessionId,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  callbackUpdate('55');
  await waitFor(() => h.fake.answers.some((answer) => answer.text === 'Нельзя'));
  expect(h.store.listTasks()).toEqual([]);
  expect(h.store.auditLines().join('\n')).toContain('callback_rejected: foreign');
  expect(h.store.findPending('55')?.consumedAt).toBeNull();
});

it('длинная callback_data отклонена', async () => {
  start();
  await untilPolling();
  const data = 'y'.repeat(80);
  callbackUpdate(data);
  await waitFor(() => h.store.auditLines().some((line) => line.includes('callback_rejected: long')));
  expect(h.store.listTasks()).toEqual([]);
  expect(h.fake.answers.some((answer) => answer.text === 'Нельзя')).toBe(true);
  expect(h.store.auditLines().join('\n')).not.toContain(data);
});

it('старые обновления при старте не выполняются', async () => {
  invite(new Date(Date.now() + 60_000).toISOString());
  const oldId = textUpdate('СТАРАЯ-ЗАДАЧА-233', 4242, 4242);
  start();
  await waitFor(() => h.store.offset() > oldId);
  expect(h.store.listTasks()).toEqual([]);
  await untilPolling();
  expect(h.store.listTasks()).toEqual([]);
  textUpdate('НОВАЯ-ЗАДАЧА-233', 4242, 4242);
  await waitFor(() => h.store.listTasks().some((task) => task.body === 'НОВАЯ-ЗАДАЧА-233'));
  expect(h.store.listTasks()).toHaveLength(1);
  expect(h.store.listTasks().some((task) => task.body.includes('СТАРАЯ'))).toBe(false);
});

it('start и help — приветствие с клавиатурой', async () => {
  start();
  await untilPolling();
  textUpdate('/start', 4242, 4242);
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('Мост на связи')));
  textUpdate('/help@bridge_bot', 4242, 4242);
  await waitFor(() => h.fake.sent.filter((message) => message.text.includes('Мост на связи')).length >= 2);
  expect(h.store.listTasks()).toEqual([]);
  expect(h.store.openInput(h.chatId, 'task')).toBeNull();
  expect(h.store.openInput(h.chatId, 'resume_text')).toBeNull();
  expect(h.store.outboxBodies().some((body) => body.includes('Новая задача'))).toBe(false);
  const greetings = h.fake.sent.filter((message) => message.text.includes('Мост на связи'));
  expect(greetings).toHaveLength(2);
  for (const message of greetings) {
    expect(message.button).toBeNull();
    expect(message.reply).toEqual(REPLY_ROWS.flat());
  }
});

it('под итогом кнопка продолжить эту сессию', async () => {
  start();
  await untilPolling();
  const keyboard = REPLY_ROWS.flat();

  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: 'итог без ключа',
    envFile: h.envFile,
    session: { source: 'manual', sessionKey: null, transcriptPath: null },
  });
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('итог без ключа')));
  const plain = h.fake.sent.find((message) => message.text.includes('итог без ключа'));
  expect(plain?.button).toBeNull();
  expect(plain?.reply).toEqual(keyboard);
  expect(h.store.outboxSessionId('итог без ключа')).not.toBeNull();
  expect(h.store.openInput(h.chatId, 'continue')).toBeNull();

  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: 'Итог с ключом готов',
    envFile: h.envFile,
    session: { source: 'hook', sessionKey: 'sess-233', transcriptPath: null },
  });
  await waitFor(() => h.fake.sent.some((message) => message.button?.text === LABEL_CONTINUE));
  const result = h.fake.sent.find((message) => message.text.includes('Итог с ключом готов'));
  expect(result?.button?.text).toBe(LABEL_CONTINUE);
  expect(result?.button?.data).not.toBe('sess-233');
  expect(result?.reply).toBeNull();
  const token = result?.button?.data ?? '';
  const pending = h.store.findPending(token);
  const session = h.store.listSessionViews().find((item) => item.sessionKey === 'sess-233');
  expect(h.store.outboxSessionId('Итог с ключом готов')).toBe(session?.id ?? null);
  expect(pending?.action).toBe('continue');
  expect(pending?.sessionId).toBe(session?.id);
  const left = Date.parse(pending?.expiresAt ?? '') - Date.now();
  expect(left).toBeGreaterThan(CONTINUE_MS - 60_000);
  expect(left).toBeLessThanOrEqual(CONTINUE_MS);

  callbackUpdate(token);
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('этой сессии')));
  expect(h.store.listTasks()).toEqual([]);
  expect(h.store.findPending(token)?.consumedAt).toBeNull();
  textUpdate('допиши отчёт', 4242, 4242);
  await waitFor(() => h.store.listTasks().some((task) => task.kind === 'resume'));
  const task = h.store.listTasks().find((item) => item.kind === 'resume');
  expect(task?.status).toBe('queued');
  expect(task?.body).toBe('допиши отчёт');
  expect(task?.sessionKey).toBe('sess-233');

  const parts = 'а'.repeat(7600);
  const partTexts = splitForHtml(parts);
  expect(partTexts).toHaveLength(2);
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: parts,
    envFile: h.envFile,
    session: { source: 'hook', sessionKey: 'sess-parts', transcriptPath: null },
  });
  await waitFor(() => h.store.outboxStatus(parts) === 'sent');
  const chunks = h.fake.sent.filter((message) => partTexts.includes(message.text));
  expect(chunks.map((message) => message.text)).toEqual(partTexts);
  expect(chunks[0]?.button).toBeNull();
  expect(chunks[0]?.reply).toEqual(keyboard);
  expect(chunks[1]?.button?.text).toBe(LABEL_CONTINUE);
  expect(chunks[1]?.reply).toBeNull();

  const fileBody = 'б'.repeat(15_200);
  const fileParts = splitForHtml(fileBody);
  expect(fileParts.length).toBeGreaterThan(2);
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: fileBody,
    envFile: h.envFile,
    session: { source: 'hook', sessionKey: 'sess-file', transcriptPath: null },
  });
  await waitFor(() => h.store.outboxStatus(fileBody) === 'sent');
  const head = h.fake.sent.findIndex((message) => message.text === fileParts[0] && message.button?.text === LABEL_CONTINUE);
  expect(head).toBeGreaterThanOrEqual(0);
  expect(h.fake.sent[head]?.method).toBe('sendMessage');
  expect(h.fake.sent[head + 1]?.method).toBe('sendDocument');
  expect(h.fake.sent[head + 1]?.button).toBeNull();

  if (session?.id === undefined) throw new Error('session was not stored');
  h.store.insertPending({
    chatId: h.chatId,
    token: 'old-continue',
    action: 'continue',
    taskId: null,
    sessionId: session.id,
    expiresAt: new Date(Date.now() - 5000).toISOString(),
  });
  callbackUpdate('old-continue');
  await waitFor(() => h.fake.answers.some((answer) => (answer.text ?? '').includes('устарела')));
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('устарела')));
  expect(h.store.listTasks().filter((item) => item.kind === 'resume')).toHaveLength(1);
  expect(h.store.auditLines().join('\n')).toContain('callback_rejected: expired');
});

it('сессии берутся из таблицы', async () => {
  h.store.insertSession({
    source: 'manual',
    sessionKey: 'should-not-matter',
    transcriptPath: join(h.dir, 'missing.jsonl'),
    title: 'Уникальная сессия 233',
    inputTokens: 3,
    outputTokens: 4,
  });
  start();
  await untilPolling();
  expect(h.fake.commands.map((command) => command.command)).toEqual(['new', 'sessions', 'progress', 'stop']);
  textUpdate('/sessions', 4242, 4242);
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('Уникальная сессия 233')));
  const message = h.fake.sent.find((item) => item.text.includes('Уникальная сессия 233'));
  expect(message?.text).toContain('3+4');
  expect(message?.text).not.toContain('should-not-matter');
  expect(message?.text).not.toContain('|');
  expect(message?.button?.data).not.toBe('should-not-matter');
  expect((message?.button?.data.length ?? 99) <= 16).toBe(true);
  expect(message?.button?.text).toBe('▶️ Продолжить');
});

it('прогресс считает выполненные и открытые шаги', async () => {
  const now = Date.now();
  h.store.insertQueuedTask({ kind: 'claude', title: 'Короткий шаг', body: 'тело', sessionKey: null });
  h.store.insertSession({
    source: 'manual',
    sessionKey: null,
    transcriptPath: null,
    title: 'сегодня claude',
    model: 'claude',
    inputTokens: 10,
    outputTokens: 2,
    createdAt: new Date(now).toISOString(),
  });
  h.store.insertSession({
    source: 'manual',
    sessionKey: null,
    transcriptPath: null,
    title: 'сегодня grok',
    model: 'grok',
    inputTokens: 7,
    outputTokens: 1,
    createdAt: new Date(now).toISOString(),
  });
  h.store.insertSession({
    source: 'manual',
    sessionKey: null,
    transcriptPath: null,
    title: 'вчера',
    model: 'claude',
    inputTokens: 99991,
    outputTokens: 99992,
    createdAt: new Date(now - 48 * 60 * 60 * 1000).toISOString(),
  });
  h.store.insertSession({
    source: 'hook',
    sessionKey: null,
    transcriptPath: null,
    title: 'без модели',
    inputTokens: 88882,
    outputTokens: 88883,
    createdAt: new Date(now).toISOString(),
  });
  const file = join(h.dir, 'steps.md');
  await Bun.write(file, '- [x] первый\n- [x] второй\n- [ ] третий\n- [x]без пробела\nне пункт\n');
  const text = collectProgress(h.store, file, h.dir, now);
  expect(text).toContain('выполнено 2');
  expect(text).toContain('открыто 1');
  expect(text).toContain('Очередь: 1');
  expect(text).toContain('Короткий шаг');
  expect(text).toContain('Claude вход 10, кеш 0, выход 2');
  expect(text).toContain('Grok вход 7, кеш 0, выход 1');
  expect(text).not.toContain('99991');
  expect(text).not.toContain('88882');
  expect(text).not.toContain('|');
  expect(text.split('\n').every((line) => line.length <= 80)).toBe(true);
});

it('живое сообщение правится не чаще 15 с', async () => {
  const telegram = new DevTelegram({ token: h.token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 });
  const send = (text: string, nowMs: number) =>
    publishProgress({ store: h.store, telegram, chatId: h.chatId, text, nowMs });
  await send('Прогресс\nШаги: выполнено 1, открыто 2', 0);
  expect(h.fake.sent).toHaveLength(1);
  expect(h.fake.textEdits).toHaveLength(0);

  await send('Прогресс\nШаги: выполнено 2, открыто 2', 1_000);
  expect(h.fake.textEdits).toHaveLength(0);

  await send('Прогресс\nШаги: выполнено 2, открыто 2', 15_000);
  expect(h.fake.textEdits).toHaveLength(1);
  expect(h.fake.textEdits[0]?.text).toContain('выполнено 2');

  await send('Прогресс\nШаги: выполнено 3, открыто 0', 16_000);
  expect(h.fake.textEdits).toHaveLength(1);

  await send('Прогресс\nШаги: выполнено 3, открыто 0', 30_000);
  expect(h.fake.textEdits).toHaveLength(2);
  expect(h.fake.textEdits[1]?.messageId).toBe(h.fake.textEdits[0]?.messageId);
});

it('отказ правки message is not modified — не ошибка', async () => {
  const telegram = new DevTelegram({ token: h.token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 });
  const send = (text: string, nowMs: number) =>
    publishProgress({ store: h.store, telegram, chatId: h.chatId, text, nowMs });
  await send('Прогресс\nШаги: выполнено 1, открыто 1', 0);
  h.fake.failNext({ code: 400, description: 'Bad Request: message is not modified' }, 'editMessageText');
  await send('Прогресс\nШаги: выполнено 2, открыто 1', 15_000);
  expect(h.fake.textEdits).toHaveLength(0);
  expect(h.store.auditLines().join('\n')).not.toContain('failed');
  expect(h.store.outboxBodies()).toEqual([]);

  await send('Прогресс\nШаги: выполнено 3, открыто 0', 30_000);
  expect(h.fake.textEdits).toHaveLength(1);
  expect(h.fake.textEdits[0]?.text).toContain('выполнено 3');
});
