import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../packages/server/src/testing/fake-telegram';
import { markdownToHtml, splitForHtml, splitIntoChunks, TELEGRAM_TEXT_LIMIT } from './format';
import { REPLY_ROWS } from './menu';
import { enqueueOutgoing, startOutboxSender } from './outbox';
import { RedactError } from './redact';
import { openStore, repoRoot, type DevTgStore } from './store';
import { DevTelegram, DevTelegramError } from './telegram';

const notifyPath = fileURLToPath(new URL('../dev-tg-notify.ts', import.meta.url));
const daemonPath = fileURLToPath(new URL('./daemon.ts', import.meta.url));
const HIDDEN = '[скрыто]';

interface Harness {
  dir: string;
  statePath: string;
  envFile: string;
  fake: FakeTelegram;
  token: string;
  chatId: string;
  store: DevTgStore;
  controller: AbortController | null;
  sender: Promise<void> | null;
  children: Bun.Subprocess[];
}

let h!: Harness;
let ready = false;

async function setup(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'dev-tg-'));
  const statePath = join(dir, 'state.db');
  const envFile = join(dir, '.env');
  await Bun.write(envFile, '');
  const fake = await startFakeTelegram();
  const token = fakeBotToken(88001);
  fake.registerBot(token);
  h = {
    dir,
    statePath,
    envFile,
    fake,
    token,
    chatId: '4242',
    store: openStore(statePath),
    controller: null,
    sender: null,
    children: [],
  };
  ready = true;
}

async function teardown(): Promise<void> {
  if (!ready) return;
  ready = false;
  h.controller?.abort();
  if (h.sender) await h.sender;
  for (const child of h.children) {
    child.kill();
    await child.exited;
  }
  h.store.close();
  await h.fake.stop();
  try {
    await rm(h.dir, { recursive: true, force: true });
  } catch {
    await Bun.sleep(200);
    await rm(h.dir, { recursive: true, force: true });
  }
}

function startSender(): void {
  const controller = new AbortController();
  h.controller = controller;
  h.sender = startOutboxSender({
    store: h.store,
    telegram: new DevTelegram({ token: h.token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 }),
    signal: controller.signal,
    retryBaseMs: 40,
    retryMaxMs: 80,
    pollMs: 20,
  }).done;
}

function childEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { ...env, NODE_ENV: 'development', ...overrides };
}

function bridgeEnv(extra: Record<string, string> = {}): Record<string, string> {
  return childEnv({
    DEV_TG_API_BASE: h.fake.baseUrl,
    DEV_TG_BOT_TOKEN: h.token,
    DEV_NOTIFY_TG_CHAT_ID: h.chatId,
    DEV_TG_STATE_PATH: h.statePath,
    DEV_TG_ENV_FILE: h.envFile,
    DEV_TG_POLL_MS: '30',
    DEV_TG_RETRY_BASE_MS: '40',
    DEV_TG_RETRY_MAX_MS: '80',
    DEV_TG_TIMEOUT_MS: '2000',
    ...extra,
  });
}

function collect(stream: ReadableStream<Uint8Array> | number | null | undefined): { text: () => string } {
  let buf = '';
  if (stream && typeof stream !== 'number') {
    const decoder = new TextDecoder();
    void (async () => {
      for await (const chunk of stream) buf += decoder.decode(chunk);
    })();
  }
  return { text: () => buf };
}

function spawnDaemon(env: Record<string, string>): { child: Bun.Subprocess; stderr: { text: () => string } } {
  const child = Bun.spawn([process.execPath, daemonPath], {
    cwd: repoRoot(),
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  collect(child.stdout);
  const stderr = collect(child.stderr);
  h.children.push(child);
  return { child, stderr };
}

async function freePort(): Promise<number> {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
  const port = server.port;
  await server.stop(true);
  return port ?? 0;
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out');
    await Bun.sleep(15);
  }
}

async function waitForPortFree(port: number): Promise<void> {
  const started = Date.now();
  for (;;) {
    try {
      const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response('') });
      await server.stop(true);
      return;
    } catch (error) {
      if (Date.now() - started > 5000) throw error;
      await Bun.sleep(30);
    }
  }
}

async function runNotify(stdin: string): Promise<number> {
  const child = Bun.spawn([process.execPath, notifyPath], {
    cwd: repoRoot(),
    env: bridgeEnv(),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  collect(child.stdout);
  collect(child.stderr);
  const sink = child.stdin;
  if (!sink || typeof sink === 'number') throw new Error('stdin was not piped');
  sink.write(stdin);
  await sink.end();
  return child.exited;
}

beforeEach(async () => {
  await setup();
});

afterEach(async () => {
  await teardown();
});

it('итог из хука доставлен', async () => {
  const started = performance.now();
  const code = await runNotify(
    JSON.stringify({
      session_id: 'sess-hook-1',
      transcript_path: join(h.dir, 'missing.jsonl'),
      last_assistant_message: 'Итог работы: всё зелёное',
    }),
  );
  const elapsed = performance.now() - started;
  expect(code).toBe(0);
  expect(elapsed).toBeLessThan(1000);
  expect(h.fake.calls).toHaveLength(0);
  expect(h.store.schemaVersion()).toBe(4);
  expect(h.store.journalMode()).toBe('wal');
  expect(h.store.sessions()).toEqual([
    { source: 'hook', title: 'Итог работы: всё зелёное', sessionKey: 'sess-hook-1' },
  ]);
  startSender();
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('всё зелёное')));
  expect(h.fake.sent.some((message) => message.text.includes('всё зелёное'))).toBe(true);
});

it('ручной текст со stdin записан', async () => {
  const started = performance.now();
  const code = await runNotify('ручной текст для очереди');
  expect(code).toBe(0);
  expect(performance.now() - started).toBeLessThan(1000);
  expect(h.fake.calls).toHaveLength(0);
  expect(h.store.outboxBodies()).toEqual(['ручной текст для очереди']);
  expect(h.store.sessions()).toEqual([
    { source: 'manual', title: 'ручной текст для очереди', sessionKey: null },
  ]);
});

it('нет сети — доставлен после восстановления, порядок тот же', async () => {
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'первый', envFile: h.envFile, session: null });
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'второй', envFile: h.envFile, session: null });
  h.fake.failNext('drop');
  startSender();
  await waitFor(() => h.fake.sent.length >= 2);
  expect(h.fake.sent.map((message) => message.text)).toEqual(['первый', 'второй']);
});

it('429 — ждёт retry_after', async () => {
  h.fake.failNext({ code: 429, retryAfter: 1 }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'подожди', envFile: h.envFile, session: null });
  const started = Date.now();
  startSender();
  await waitFor(() => h.fake.sent.length === 1, 5000);
  expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  expect(h.fake.sent[0]?.text).toBe('подожди');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage')).toHaveLength(2);
});

it('400 разметки — уходит текстом', async () => {
  h.fake.failNext({ code: 400, description: "Bad Request: can't parse entities" }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: '**жирный**', envFile: h.envFile, session: null });
  startSender();
  await waitFor(() => h.fake.sent.length === 1);
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage')).toHaveLength(2);
  expect(h.fake.sent[0]?.parseMode).toBeNull();
  expect(h.fake.sent[0]?.text).toBe('**жирный**');
});

it('длинный итог — файлом', async () => {
  const line = 'abc'.repeat(50);
  const lines: string[] = [];
  let text = '';
  do {
    lines.push(line);
    text = lines.join('\n');
  } while (splitIntoChunks(text).length <= 2);
  enqueueOutgoing(h.store, { chatId: h.chatId, text, envFile: h.envFile, session: null });
  startSender();
  await waitFor(() => h.fake.sent.some((message) => message.method === 'sendDocument'));
  const messages = h.fake.sent.filter((message) => message.method === 'sendMessage');
  const documents = h.fake.sent.filter((message) => message.method === 'sendDocument');
  expect(messages).toHaveLength(1);
  expect(documents).toHaveLength(1);
  expect(messages[0]?.text.length).toBeLessThan(text.length);
  expect(documents[0]?.file?.name).toMatch(/^itog-\d+\.md$/);
  expect(documents[0]?.file?.mime).toBe('text/markdown');
  expect(documents[0]?.file?.size).toBe(new TextEncoder().encode(text).length);
});

it('токен бота скрыт в тексте', async () => {
  const leaked = `8800112233:${'A'.repeat(35)}`;
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: `в логе ${leaked} конец`,
    envFile: h.envFile,
    session: null,
  });
  startSender();
  await waitFor(() => h.fake.sent.length === 1);
  expect(h.fake.sent[0]?.text).not.toContain(leaked);
  expect(h.fake.sent[0]?.text).toContain(HIDDEN);
  expect(h.store.outboxBodies()[0]).not.toContain(leaked);
});

it('значение PIN_MASTER_KEY скрыто', async () => {
  const secret = 'pmk-test-value-0123456789ABCDEF';
  await Bun.write(h.envFile, `PIN_MASTER_KEY=${secret}\nDEV_NOTIFY_TG_CHAT_ID=4242\n`);
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: `ключ ${secret} и чат 4242`,
    envFile: h.envFile,
    session: null,
  });
  startSender();
  await waitFor(() => h.fake.sent.length === 1);
  expect(h.fake.sent[0]?.text).not.toContain(secret);
  expect(h.fake.sent[0]?.text).toContain(HIDDEN);
  expect(h.fake.sent[0]?.text).toContain('4242');
});

it('блок PEM скрыт', async () => {
  const body = 'PEMBODY0123456789abcdefPEM';
  const pem = `-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----`;
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: `до\n${pem}\nпосле`,
    envFile: h.envFile,
    session: null,
  });
  startSender();
  await waitFor(() => h.fake.sent.length === 1);
  const text = h.fake.sent[0]?.text ?? '';
  expect(text).not.toContain(body);
  expect(text).not.toContain('BEGIN RSA PRIVATE KEY');
  expect(text).toContain(HIDDEN);
  expect(text).toContain('до');
  expect(text).toContain('после');
});

it('ошибка очистки — не отправлено', async () => {
  const marker = 'LEAK-MARKER-not-stored';
  let failed = false;
  try {
    enqueueOutgoing(h.store, {
      chatId: h.chatId,
      text: `текст ${marker}`,
      envFile: h.dir,
      session: { source: 'manual', sessionKey: null, transcriptPath: null },
    });
  } catch (error) {
    failed = error instanceof RedactError;
  }
  expect(failed).toBe(true);
  expect(h.store.outboxBodies()).toEqual([]);
  expect(h.store.sessions()).toEqual([]);
  expect(h.store.auditLines().join('\n')).toContain('redact_failed');
  expect(h.store.auditLines().join('\n')).not.toContain(marker);
  expect(h.fake.sent).toHaveLength(0);
  expect(h.fake.calls).toHaveLength(0);
});

it('перезапуск не шлёт отправленное повторно', async () => {
  h.store.close();
  const port = await freePort();
  const ready = join(h.dir, 'ready');
  const marker = 'маркер-перезапуска';
  const env = bridgeEnv({ DEV_TG_PORT: String(port), DEV_TG_READY_FILE: ready });
  const first = spawnDaemon(env);
  await waitFor(() => existsSync(ready));
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('Мост запущен')));
  const writer = openStore(h.statePath);
  try {
    enqueueOutgoing(writer, { chatId: h.chatId, text: marker, envFile: h.envFile, session: null });
  } finally {
    writer.close();
  }
  const watch = openStore(h.statePath);
  try {
    await waitFor(() => watch.outboxStatus(marker) === 'sent');
  } finally {
    watch.close();
  }
  expect(h.fake.sent.filter((message) => message.text === marker)).toHaveLength(1);
  first.child.kill();
  await first.child.exited;
  await waitForPortFree(port);
  await rm(ready, { force: true });
  spawnDaemon(env);
  await waitFor(() => existsSync(ready));
  await waitFor(() => h.fake.sent.filter((message) => message.text.includes('Мост запущен')).length >= 2);
  expect(h.fake.sent.filter((message) => message.text === marker)).toHaveLength(1);
  const startup = h.fake.sent.find((message) => message.text.includes('Мост запущен'));
  expect(startup?.text).not.toContain('Не выполнено');
  expect(startup?.button).toBeNull();
  expect(startup?.reply).toEqual(REPLY_ROWS.flat());
});

it('второй процесс не запускается', async () => {
  h.store.close();
  const port = await freePort();
  const ready = join(h.dir, 'ready');
  const env = bridgeEnv({ DEV_TG_PORT: String(port), DEV_TG_READY_FILE: ready });
  const first = spawnDaemon(env);
  await waitFor(() => existsSync(ready));
  const second = spawnDaemon(env);
  const code = await Promise.race([second.child.exited, Bun.sleep(5000).then(() => -1)]);
  expect(code).not.toBe(0);
  expect(first.child.exitCode).toBeNull();
  expect(second.stderr.text().toLowerCase()).toContain('busy');
  expect(second.stderr.text()).not.toContain(h.token);
});

it('production — отказ запуска', async () => {
  h.store.close();
  const port = await freePort();
  const ready = join(h.dir, 'ready-prod');
  const { child, stderr } = spawnDaemon(
    bridgeEnv({ NODE_ENV: 'production', DEV_TG_PORT: String(port), DEV_TG_READY_FILE: ready }),
  );
  const code = await Promise.race([child.exited, Bun.sleep(3000).then(() => -1)]);
  expect(code).toBe(1);
  expect(existsSync(ready)).toBe(false);
  expect(h.fake.calls).toHaveLength(0);
  expect(stderr.text()).toContain('production');
  expect(stderr.text()).not.toContain(h.token);
});

it('токен не попадает в ошибку сети', async () => {
  const token = `4242424242:${'Z'.repeat(35)}`;
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  };
  try {
    const closed = await freePort();
    const direct = new DevTelegram({ token, baseUrl: `http://127.0.0.1:${closed}`, timeoutMs: 2000 });
    let caught: unknown;
    try {
      await direct.sendMessage(h.chatId, `сообщение ${token}`, false);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DevTelegramError);
    const error = caught as DevTelegramError;
    expect(error.kind).toBe('network');
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toContain(token);
    expect(error.stack ?? '').not.toContain(token);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(token);

    h.fake.registerBot(token);
    h.fake.failNext('drop');
    const client = new DevTelegram({ token, baseUrl: h.fake.baseUrl, timeoutMs: 2000 });
    enqueueOutgoing(h.store, { chatId: h.chatId, text: 'после обрыва', envFile: h.envFile, session: null });
    const controller = new AbortController();
    h.controller = controller;
    h.sender = startOutboxSender({
      store: h.store,
      telegram: client,
      signal: controller.signal,
      retryBaseMs: 40,
      retryMaxMs: 80,
      pollMs: 20,
    }).done;
    await waitFor(() => h.fake.sent.some((message) => message.text === 'после обрыва'));
  } finally {
    console.error = original;
  }
  expect(logged.join('\n')).not.toContain(token);
  expect(h.fake.sent.some((message) => message.text.includes(token))).toBe(false);
});

it('отвергнутое навсегда не блокирует следующие', async () => {
  for (const sample of ['&'.repeat(20_000), '<'.repeat(20_000)]) {
    const parts = splitForHtml(sample);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(markdownToHtml(part).length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
  }

  const blocked = 'BLOCK-THIS-BODY';
  h.fake.failNext({ code: 400, description: 'Bad Request: message is too long' }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: blocked, envFile: h.envFile, session: null });
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'следующее', envFile: h.envFile, session: null });
  startSender();
  await waitFor(
    () =>
      h.store.outboxMeta(blocked)?.status === 'failed' &&
      h.store.outboxStatus('следующее') === 'sent' &&
      h.fake.sent.some((message) => message.text.startsWith('Не доставлено #')),
  );
  expect(h.store.outboxMeta(blocked)?.status).toBe('failed');
  expect(h.store.outboxMeta(blocked)?.failReason ?? '').toContain('too long');
  expect(h.store.auditLines().join('\n')).toContain('outbox_failed');
  expect(h.store.auditLines().join('\n')).not.toContain(blocked);
  expect(h.fake.sent.some((message) => message.text.includes(blocked))).toBe(false);
  expect(h.fake.sent.filter((message) => message.text.startsWith('Не доставлено #'))).toHaveLength(1);
  const afterBlock = h.fake.calls.filter((call) => call.method === 'sendMessage').length;
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'контрольное', envFile: h.envFile, session: null });
  await waitFor(() => h.store.outboxStatus('контрольное') === 'sent');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage').length).toBe(afterBlock + 1);
  expect(h.store.outboxMeta(blocked)?.status).toBe('failed');
  expect(h.fake.sent.filter((message) => message.text.startsWith('Не доставлено #'))).toHaveLength(1);

  const beforeMissing = h.fake.calls.filter((call) => call.method === 'sendMessage').length;
  h.fake.failNext({ code: 400, description: 'Bad Request: chat not found' }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'до-старта', envFile: h.envFile, session: null });
  await waitFor(() => h.store.outboxStatus('до-старта') === 'sent');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage').length).toBeGreaterThanOrEqual(beforeMissing + 2);
  expect(h.fake.sent.filter((message) => message.text.startsWith('Не доставлено #'))).toHaveLength(1);

  const beforePlain = h.fake.calls.filter((call) => call.method === 'sendMessage').length;
  h.fake.failNext({ code: 400, description: "Bad Request: can't parse entities" }, 'sendMessage');
  h.fake.failNext({ code: 400, description: 'Bad Request: chat not found' }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'PLAIN-RETRY', envFile: h.envFile, session: null });
  await waitFor(() => h.store.outboxStatus('PLAIN-RETRY') === 'sent');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage').length).toBeGreaterThanOrEqual(beforePlain + 3);
  expect(h.fake.sent.filter((message) => message.text.startsWith('Не доставлено #'))).toHaveLength(1);

  const before401 = h.fake.calls.filter((call) => call.method === 'sendMessage').length;
  h.fake.failNext({ code: 401, description: 'Unauthorized' }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'после-401', envFile: h.envFile, session: null });
  await waitFor(() => h.store.outboxStatus('после-401') === 'sent');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage').length).toBeGreaterThanOrEqual(before401 + 2);

  const before403 = h.fake.calls.filter((call) => call.method === 'sendMessage').length;
  h.fake.failNext({ code: 403, description: 'Forbidden: bot was blocked by the user' }, 'sendMessage');
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'после-403', envFile: h.envFile, session: null });
  await waitFor(() => h.store.outboxStatus('после-403') === 'sent');
  expect(h.fake.calls.filter((call) => call.method === 'sendMessage').length).toBeGreaterThanOrEqual(before403 + 2);
});

it('постоянная клавиатура у сообщений очереди', async () => {
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'Мост запущен.', envFile: h.envFile, session: null });
  enqueueOutgoing(h.store, { chatId: h.chatId, text: 'служебное', envFile: h.envFile, session: null });
  startSender();
  await waitFor(() => h.fake.sent.length >= 2);
  expect(h.fake.sent.map((message) => message.text)).toEqual(['Мост запущен.', 'служебное']);
  for (const message of h.fake.sent) {
    expect(message.button).toBeNull();
    expect(message.reply).toEqual(REPLY_ROWS.flat());
  }
  expect(h.store.outboxSessionId('Мост запущен.')).toBeNull();
  expect(h.store.outboxSessionId('служебное')).toBeNull();
});

it('в старте сказано сколько сообщений пропущено', async () => {
  h.store.close();
  h.fake.pushUpdate({
    message: {
      message_id: 1,
      date: 1,
      chat: { id: Number(h.chatId), type: 'private' },
      from: { id: Number(h.chatId), is_bot: false, first_name: 'Dev' },
      text: 'пока-выключен-1',
    },
  });
  h.fake.pushUpdate({
    message: {
      message_id: 2,
      date: 1,
      chat: { id: Number(h.chatId), type: 'private' },
      from: { id: Number(h.chatId), is_bot: false, first_name: 'Dev' },
      text: 'пока-выключен-2',
    },
  });
  const port = await freePort();
  const ready = join(h.dir, 'ready-skip');
  spawnDaemon(bridgeEnv({ DEV_TG_PORT: String(port), DEV_TG_READY_FILE: ready }));
  await waitFor(() => existsSync(ready));
  await waitFor(() => h.fake.sent.some((message) => message.text.includes('Не выполнено сообщений, присланных пока мост был выключен: 2')));
  const startup = h.fake.sent.find((message) => message.text.includes('Мост запущен'));
  expect(startup?.text).toContain('Не выполнено сообщений, присланных пока мост был выключен: 2');
  expect(startup?.button).toBeNull();
  expect(startup?.reply).toEqual(REPLY_ROWS.flat());
  expect(h.fake.sent.some((message) => message.text.includes('пока-выключен'))).toBe(false);
  const watch = openStore(h.statePath);
  try {
    expect(watch.listTasks()).toEqual([]);
    expect(watch.outboxBodies().join('\n')).not.toContain('пока-выключен');
    expect(watch.auditLines().some((line) => line.includes('startup_discard') && line.includes('count=2'))).toBe(true);
  } finally {
    watch.close();
  }
});

const SCHEMA_V1 = `
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'interrupted', 'cancelled')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  workspace TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  session_key TEXT,
  pid INTEGER,
  model TEXT,
  gate_rounds INTEGER NOT NULL DEFAULT 0,
  tree_hash TEXT
);
CREATE INDEX tasks_status ON tasks (status);
CREATE TABLE task_runs (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks (id),
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  pid INTEGER,
  exit_code INTEGER
);
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent')),
  sent_parts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX outbox_pending ON outbox (id) WHERE status = 'pending';
CREATE TABLE pending_inputs (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  task_id INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  consumed_at TEXT
);
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  session_key TEXT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  transcript_path TEXT,
  source TEXT NOT NULL CHECK (source IN ('hook', 'manual'))
);
CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL
);
`;

it('схема версии 1 дополняется', () => {
  const path = join(h.dir, 'v1.db');
  const db = new Database(path, { create: true, strict: true });
  db.exec(SCHEMA_V1);
  db.exec('PRAGMA user_version = 1');
  db.exec(
    `INSERT INTO outbox (chat_id, body, status, sent_parts, created_at) VALUES ('1', 'старое', 'pending', 0, '2020-01-01T00:00:00.000Z')`,
  );
  db.exec(
    `INSERT INTO sessions (session_key, title, created_at, transcript_path, source) VALUES (NULL, 'старая', '2020-01-01T00:00:00.000Z', NULL, 'manual')`,
  );
  db.close();
  const store = openStore(path);
  try {
    expect(store.schemaVersion()).toBe(4);
    expect(store.outboxBodies()).toEqual(['старое']);
    expect(store.outboxSessionId('старое')).toBeNull();
    const id = store.insertOutbox('1', 'новое');
    store.markFailed(id, '400 chat not found');
    expect(store.outboxMeta('новое')).toEqual({ status: 'failed', failReason: '400 chat not found' });
    expect(store.listSessionViews()[0]?.title).toBe('старая');
    expect(store.listSessionViews()[0]?.model).toBeNull();
    expect(store.listSessionViews()[0]?.cacheTokens).toBeNull();
    const sessionId = store.insertSession({
      source: 'manual',
      sessionKey: 'key-1',
      transcriptPath: null,
      title: 'связь',
    });
    store.insertOutbox('1', 'связано', sessionId);
    expect(store.outboxSessionId('связано')).toBe(sessionId);
    store.insertPending({
      chatId: '1',
      token: '1',
      action: 'task',
      taskId: null,
      sessionId: 7,
      expiresAt: null,
    });
    expect(store.findPending('1')?.sessionId).toBe(7);
  } finally {
    store.close();
  }

  const current = join(h.dir, 'v2.db');
  const db2 = new Database(current, { create: true, strict: true });
  db2.exec(SCHEMA_V1);
  db2.exec('ALTER TABLE sessions ADD COLUMN model TEXT');
  db2.exec('ALTER TABLE pending_inputs ADD COLUMN session_id INTEGER');
  db2.exec(`
CREATE TABLE outbox_v2 (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  sent_parts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  fail_reason TEXT
);
INSERT INTO outbox_v2 (id, chat_id, body, status, sent_parts, created_at, sent_at, fail_reason)
SELECT id, chat_id, body, status, sent_parts, created_at, sent_at, NULL FROM outbox;
DROP TABLE outbox;
ALTER TABLE outbox_v2 RENAME TO outbox;
CREATE INDEX outbox_pending ON outbox (id) WHERE status = 'pending';
`);
  db2.exec(
    `INSERT INTO outbox (chat_id, body, status, sent_parts, created_at) VALUES ('1', 'из-второй', 'pending', 0, '2020-01-01T00:00:00.000Z')`,
  );
  db2.exec('PRAGMA user_version = 2');
  db2.close();
  const upgraded = openStore(current);
  try {
    expect(upgraded.schemaVersion()).toBe(4);
    expect(upgraded.outboxBodies()).toEqual(['из-второй']);
    expect(upgraded.outboxSessionId('из-второй')).toBeNull();
    const sessionId = upgraded.insertSession({
      source: 'hook',
      sessionKey: 'key-2',
      transcriptPath: null,
      title: 'вторая',
    });
    upgraded.insertOutbox('1', 'новая-связь', sessionId);
    expect(upgraded.outboxSessionId('новая-связь')).toBe(sessionId);
  } finally {
    upgraded.close();
  }
});
