import { afterEach, beforeEach, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../packages/server/src/testing/fake-telegram';
import { findClaudeBin, claudeLaunchArgs, readConductorPrompt } from './claude-runner';
import { formatStartup } from './daemon';
import { LABEL_CONTINUE, LABEL_RETRY, LABEL_STOP, textReply } from './menu';
import { enqueueOutgoing, startOutboxSender } from './outbox';
import { startPoller, type PollerOptions } from './poller';
import { agentLaunchArgs, resolveAgentBin } from './grok-runner';
import { submitGrokJob } from './grok-job';
import { childEnv, LOG_MAX_AGE_MS, openLogSink, parseStreamLine, pruneLogs, withRuntime } from './runner';
import { interruptRunning, startScheduler, type SchedulerOptions } from './scheduler';
import { openStore, type DevTgStore } from './store';
import { DevTelegram } from './telegram';
import { collectProgress } from './views';

const PROMPT = fileURLToPath(new URL('./conductor-prompt.md', import.meta.url));
const FORBIDDEN = ['--dangerously-skip-permissions', '--force', '--yolo', 'bypassPermissions'];

const FAKE = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.argv.includes('--sleep')) {
  setInterval(() => {}, 1000);
} else {
  const cwd = process.cwd();
  const stdin = await new Response(Bun.stdin.stream()).text();
  writeFileSync(join(cwd, 'stdin.txt'), stdin);
  const control = JSON.parse(readFileSync(join(cwd, 'fake-control.json'), 'utf8'));
  const mode = typeof control.mode === 'string' ? control.mode : 'ok';
  if (mode === 'tree') {
    const child = Bun.spawn([process.execPath, import.meta.path, '--sleep'], {
      cwd,
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    });
    writeFileSync(join(cwd, 'pids.txt'), process.pid + '\\n' + child.pid + '\\n');
    await new Promise(() => {});
  } else if (mode === 'silent') {
    writeFileSync(join(cwd, 'pids.txt'), String(process.pid) + '\\n');
    await new Promise(() => {});
  } else if (mode === 'fail') {
    process.stdout.write('{"type":"system","subtype":"init","session_id":"sess-fail"}\\n');
    process.exitCode = 1;
  } else {
    if (mode === 'argv') writeFileSync(join(cwd, 'argv.json'), JSON.stringify(process.argv));
    if (mode === 'env') writeFileSync(join(cwd, 'env.json'), JSON.stringify(process.env));
    if (mode === 'flood') process.stdout.write('x'.repeat(2000) + '\\n');
    if (mode === 'junk') {
      process.stdout.write('not json\\n');
      process.stdout.write('{"type":"from-the-future","answer":42}\\n');
      process.stdout.write('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"rm -rf /tmp/nope"}}],"usage":{"input_tokens":1,"output_tokens":1}}}\\n');
      process.stdout.write('{"type":"system","subtype":"init","session_id":"sess-234"}\\n');
      process.stdout.write('{"type":"result","subtype":"success","usage":{"input_tokens":3,"output_tokens":4}}\\n');
    }
    if (mode === 'claude-usage') {
      process.stdout.write('{"type":"assistant","message":{"usage":{"input_tokens":1,"output_tokens":1}}}\\n');
      process.stdout.write('{"type":"result","subtype":"success","usage":{"input_tokens":2,"cache_creation_input_tokens":12000,"cache_read_input_tokens":34000,"output_tokens":150}}\\n');
    }
    appendFileSync(join(cwd, 'runs.log'), stdin + '\\n');
    if (mode === 'hold' || mode === 'hold-fail') {
      const name = stdin.trim();
      while (!existsSync(join(cwd, 'go-' + name))) await Bun.sleep(20);
    }
    if (mode === 'hold-fail') process.exitCode = 1;
    if (mode !== 'junk' && mode !== 'flood' && mode !== 'claude-usage') {
      process.stdout.write('{"type":"system","subtype":"init","session_id":"s1"}\\n');
    }
  }
}
`;

interface Harness {
  dir: string;
  logs: string;
  script: string;
  envFile: string;
  chatId: string;
  store: DevTgStore;
  controller: AbortController | null;
  done: Promise<void> | null;
  sender: Promise<void> | null;
  poller: Promise<void> | null;
  fake: FakeTelegram | null;
  token: string;
  sleeper: ReturnType<typeof Bun.spawn> | null;
}

let h!: Harness;
let ready = false;
let invites = 0;
let callbacks = 0;

async function setup(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'dev-tg-run-'));
  const logs = join(dir, 'logs');
  mkdirSync(logs, { recursive: true });
  const script = join(dir, 'fake.ts');
  const envFile = join(dir, '.env');
  writeFileSync(script, FAKE);
  writeFileSync(envFile, '');
  await Bun.write(join(dir, 'PROGRESS.md'), '- [ ] черновик\n');
  await setModeAt(dir, 'ok');
  h = {
    dir,
    logs,
    script,
    envFile,
    chatId: '4242',
    store: openStore(join(dir, 'state.db')),
    controller: null,
    done: null,
    sender: null,
    poller: null,
    fake: null,
    token: '',
    sleeper: null,
  };
  ready = true;
}

async function teardown(): Promise<void> {
  if (!ready) return;
  ready = false;
  h.controller?.abort();
  if (h.done) await h.done;
  if (h.poller) await h.poller;
  if (h.sender) await h.sender;
  if (h.sleeper && alive(h.sleeper.pid)) await killPid(h.sleeper.pid);
  h.store.close();
  if (h.fake) await h.fake.stop();
  try {
    await rm(h.dir, { recursive: true, force: true });
  } catch {
    await Bun.sleep(200);
    await rm(h.dir, { recursive: true, force: true });
  }
}

function start(extra: Partial<SchedulerOptions> = {}): void {
  const controller = new AbortController();
  h.controller = controller;
  h.done = startScheduler({
    store: h.store,
    signal: controller.signal,
    chatId: h.chatId,
    envFile: h.envFile,
    workspace: h.dir,
    grokDir: h.dir,
    logDir: h.logs,
    claudeBin: h.script,
    agentBin: h.script,
    promptPath: PROMPT,
    pollMs: 20,
    idleMs: 60_000,
    claudeHardMs: 60_000,
    grokHardMs: 60_000,
    gate: async () => ({ ok: true, summary: 'Проверка: пройдена', treeHash: 'abc123', exitCode: 0 }),
    ...extra,
  }).done;
}

async function connect(): Promise<void> {
  h.fake = await startFakeTelegram();
  h.token = fakeBotToken(88034);
  h.fake.registerBot(h.token);
}

function startIo(): void {
  if (!h.fake) throw new Error('telegram fake is not running');
  const controller = h.controller ?? new AbortController();
  h.controller = controller;
  const telegram = () => new DevTelegram({ token: h.token, baseUrl: h.fake!.baseUrl, timeoutMs: 2000 });
  h.sender = startOutboxSender({
    store: h.store,
    telegram: telegram(),
    signal: controller.signal,
    retryBaseMs: 20,
    retryMaxMs: 40,
    pollMs: 15,
  }).done;
  h.poller = startPoller(pollerOptions(controller.signal, telegram())).done;
}

function pollerOptions(signal: AbortSignal, telegram: DevTelegram): PollerOptions {
  return {
    store: h.store,
    telegram,
    chatId: h.chatId,
    signal,
    envFile: h.envFile,
    progressFile: join(h.dir, 'PROGRESS.md'),
    cloneDir: h.dir,
    retryBaseMs: 20,
    retryMaxMs: 40,
    conflictMs: 40,
    updatesTimeoutSeconds: 1,
  };
}

async function setMode(mode: string): Promise<void> {
  await setModeAt(h.dir, mode);
}

function setModeAt(dir: string, mode: string): Promise<number> {
  return Bun.write(join(dir, 'fake-control.json'), JSON.stringify({ mode }));
}

function queueText(text: string): void {
  invites += 1;
  h.store.insertPending({
    chatId: h.chatId,
    token: `inv-${invites}`,
    action: 'task',
    taskId: null,
    sessionId: null,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  textReply(h.store, h.chatId, text, false, Date.now());
}

function textUpdate(text: string): void {
  h.fake?.pushUpdate({
    message: {
      message_id: 1,
      date: 1,
      chat: { id: 4242, type: 'private' },
      from: { id: 4242, is_bot: false, first_name: 'Dev' },
      text,
    },
  });
}

function callbackUpdate(data: string): void {
  callbacks += 1;
  h.fake?.pushUpdate({
    callback_query: {
      id: `cb-${callbacks}`,
      from: { id: 4242, is_bot: false, first_name: 'Dev' },
      data,
      message: { message_id: 1, date: 1, chat: { id: 4242, type: 'private' } },
    },
  });
}

async function untilPolling(): Promise<void> {
  await waitFor(() => (h.fake?.calls.filter((call) => call.method === 'getUpdates').length ?? 0) >= 2);
}

function taskByBody(body: string) {
  return h.store.listTasks().find((task) => task.body === body);
}

async function git(cwd: string, args: string[]): Promise<void> {
  const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`git ${args.join(' ')} → ${code} ${stderr}`);
}

async function initRepo(dir: string, mode = 'argv'): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await setModeAt(dir, mode);
  await Bun.write(join(dir, 'file.txt'), 'a\n');
  await git(dir, ['init', '-b', 'main']);
  await git(dir, ['config', 'user.email', 'dev@example.com']);
  await git(dir, ['config', 'user.name', 'Dev']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'init']);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function killPid(pid: number): Promise<void> {
  const proc = Bun.spawn(['taskkill', '/PID', String(pid), '/T', '/F'], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  await proc.exited;
}

function readPids(dir = h.dir): number[] {
  return readFileSync(join(dir, 'pids.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((item) => Number(item));
}

function dirSize(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isFile()) total += statSync(path).size;
  }
  return total;
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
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

it('задачи идут по очереди', async () => {
  await setMode('hold');
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'первая', body: 'one', sessionKey: null });
  h.store.insertQueuedTask({ kind: 'claude', title: 'вторая', body: 'two', sessionKey: null });
  await waitFor(() => existsSync(join(h.dir, 'runs.log')) && readFileSync(join(h.dir, 'runs.log'), 'utf8') === 'one\n');
  await Bun.sleep(250);
  expect(readFileSync(join(h.dir, 'runs.log'), 'utf8')).toBe('one\n');
  expect(taskByBody('two')?.status).toBe('queued');
  writeFileSync(join(h.dir, 'go-one'), '1');
  await waitFor(() => existsSync(join(h.dir, 'runs.log')) && readFileSync(join(h.dir, 'runs.log'), 'utf8').startsWith('one\ntwo\n'));
  expect(taskByBody('one')?.status).toBe('done');
  expect(taskByBody('two')?.status).toBe('running');
  writeFileSync(join(h.dir, 'go-two'), '1');
  await waitFor(() => taskByBody('two')?.status === 'done');
});

it('вторая задача получает номер в очереди', async () => {
  await setMode('hold');
  const dummy = h.store.insertQueuedTask({ kind: 'claude', title: 'пустышка', body: 'dummy', sessionKey: null });
  expect(h.store.cancelIfQueued(dummy)).toBe(true);
  start();
  queueText('hold-a');
  await waitFor(() => taskByBody('hold-a')?.status === 'running');
  await waitFor(() => existsSync(join(h.dir, 'runs.log')) && readFileSync(join(h.dir, 'runs.log'), 'utf8') === 'hold-a\n');
  queueText('hold-b');
  const second = taskByBody('hold-b');
  if (!second) throw new Error('second task was not stored');
  expect(second.id).toBe(3);
  expect(second.status).toBe('queued');
  expect(h.store.queueNumber(second.id)).toBe(2);
  expect(h.store.outboxBodies()).toContain('В очереди #3, номер 2');
  expect(readFileSync(join(h.dir, 'runs.log'), 'utf8')).toBe('hold-a\n');
});

it('ребёнок не видит PIN_MASTER_KEY и токен бота', async () => {
  const pin = 'pin-secret-234-ZZZZ';
  const token = '99999:token-secret-234-AAAAAAAA';
  const filtered = childEnv({ ...process.env, PIN_MASTER_KEY: pin, DEV_TG_BOT_TOKEN: token });
  expect(filtered.PIN_MASTER_KEY).toBeUndefined();
  expect(filtered.DEV_TG_BOT_TOKEN).toBeUndefined();
  expect(JSON.stringify(filtered)).not.toContain(pin);
  expect(JSON.stringify(filtered)).not.toContain(token);
  expect(filtered.PATH ?? filtered.Path).toBeTruthy();

  await setMode('env');
  start({ env: { ...process.env, PIN_MASTER_KEY: pin, DEV_TG_BOT_TOKEN: token } });
  h.store.insertQueuedTask({ kind: 'claude', title: 'env', body: 'env-body', sessionKey: null });
  await waitFor(() => existsSync(join(h.dir, 'env.json')));
  const text = readFileSync(join(h.dir, 'env.json'), 'utf8');
  const env = JSON.parse(text) as Record<string, string>;
  expect(env.PIN_MASTER_KEY).toBeUndefined();
  expect(env.DEV_TG_BOT_TOKEN).toBeUndefined();
  expect(text).not.toContain(pin);
  expect(text).not.toContain(token);
  expect(text).not.toContain('PIN_MASTER_KEY');
  expect(env.PATH ?? env.Path).toBeTruthy();
});

it('нет флагов снятия проверок', async () => {
  const prompt = readConductorPrompt(PROMPT);
  expect(prompt.split('\n').length).toBeLessThanOrEqual(15);
  await setMode('argv');
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'argv', body: 'args-1', sessionKey: null });
  await waitFor(() => existsSync(join(h.dir, 'argv.json')));
  const first = JSON.parse(readFileSync(join(h.dir, 'argv.json'), 'utf8')) as string[];
  expect(first.slice(first.indexOf('--print'))).toEqual(claudeLaunchArgs(prompt, null));
  for (const flag of FORBIDDEN) expect(first).not.toContain(flag);
  expect(first[first.indexOf('--permission-mode') + 1]).toBe('auto');

  await waitFor(() => taskByBody('args-1')?.status === 'done');
  h.store.insertQueuedTask({
    kind: 'resume',
    title: 'снова',
    body: 'args-2',
    sessionKey: 'sess-resume',
  });
  await waitFor(() => {
    if (!existsSync(join(h.dir, 'argv.json'))) return false;
    const argv = JSON.parse(readFileSync(join(h.dir, 'argv.json'), 'utf8')) as string[];
    return argv.includes('sess-resume');
  });
  const resumed = JSON.parse(readFileSync(join(h.dir, 'argv.json'), 'utf8')) as string[];
  expect(resumed.slice(resumed.indexOf('--print'))).toEqual(claudeLaunchArgs(prompt, 'sess-resume'));
  for (const flag of FORBIDDEN) expect(resumed).not.toContain(flag);

  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  submitGrokJob(h.store, {
    title: 'модель',
    body: 'grok-body',
    model: 'grok-test-234',
    workspace: clone,
  });
  await waitFor(() => existsSync(join(clone, 'argv.json')));
  const grok = JSON.parse(readFileSync(join(clone, 'argv.json'), 'utf8')) as string[];
  const grokArgs = agentLaunchArgs('grok-test-234');
  if (!grokArgs) throw new Error('model was rejected');
  expect(grok.slice(grok.indexOf('--print'))).toEqual(grokArgs);
  for (const flag of FORBIDDEN) expect(grok).not.toContain(flag);
  expect(grok).not.toContain('--permission-mode');

  const home = join(h.dir, 'home');
  const older = join(home, '.vscode', 'extensions', 'anthropic.claude-code-1.0.0', 'resources', 'native-binary');
  const newer = join(home, '.cursor', 'extensions', 'anthropic.claude-code-2.0.0', 'resources', 'native-binary');
  mkdirSync(older, { recursive: true });
  writeFileSync(join(older, 'claude.exe'), '');
  utimesSync(join(home, '.vscode', 'extensions', 'anthropic.claude-code-1.0.0'), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  mkdirSync(newer, { recursive: true });
  writeFileSync(join(newer, 'claude.exe'), '');
  expect(findClaudeBin(home)).toBe(join(newer, 'claude.exe'));
});

it('текст с кавычками и символами оболочки доходит как есть', async () => {
  const body = 'say "hi" \'ok\' `cmd` $(echo) & | < > ^ %PATH% ;\nline2';
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'кавычки', body, sessionKey: null });
  await waitFor(() => existsSync(join(h.dir, 'stdin.txt')));
  expect(readFileSync(join(h.dir, 'stdin.txt'), 'utf8')).toBe(body);
  await waitFor(() => taskByBody(body)?.status === 'done');
});

it('неизвестное событие не ломает разбор', async () => {
  expect(parseStreamLine('')).toBeNull();
  expect(parseStreamLine('not json')).toBeNull();
  expect(parseStreamLine('{"type":"nope","x":1}')).toEqual({
    sessionId: null,
    tool: null,
    inputTokens: null,
    cacheTokens: null,
    outputTokens: null,
    usageIsTotal: false,
  });
  const tool = parseStreamLine(
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"rm -rf"}}]}}',
  );
  expect(tool?.tool).toBe('Bash');
  expect(JSON.stringify(tool)).not.toContain('rm -rf');

  await setMode('junk');
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'мусор', body: 'junk-body', sessionKey: null });
  await waitFor(() => taskByBody('junk-body')?.status === 'done');
  const task = taskByBody('junk-body');
  expect(task?.sessionKey).toBe('sess-234');
  expect(h.store.getKv(`tool:${task?.id}`)).toBe('Bash');
  expect(h.store.getKv(`tool:${task?.id}`)).not.toContain('rm');
  const session = h.store.listSessionViews().find((item) => item.sessionKey === 'sess-234');
  expect(session?.inputTokens).toBe(3);
  expect(session?.outputTokens).toBe(4);
  const raw = readdirSync(h.logs)
    .map((name) => readFileSync(join(h.logs, name), 'utf8'))
    .join('\n');
  expect(raw).toContain('from-the-future');
  expect(raw).toContain('rm -rf');
});

it('нет событий — предупреждение один раз, процесс жив', async () => {
  await setMode('silent');
  start({ idleMs: 300, claudeHardMs: 60_000 });
  h.store.insertQueuedTask({ kind: 'claude', title: 'тишина', body: 'silent-body', sessionKey: null });
  await waitFor(
    () =>
      existsSync(join(h.dir, 'pids.txt')) &&
      h.store.outboxBodies().filter((body) => body.includes('Нет событий')).length === 1,
  );
  const task = h.store.taskById(taskByBody('silent-body')?.id ?? 0);
  expect(task?.status).toBe('running');
  expect(task?.pid).toBe(readPids()[0]);
  expect(alive(task?.pid ?? 0)).toBe(true);
  expect(h.store.outboxBodies().some((body) => body.includes(LABEL_STOP))).toBe(true);
  await Bun.sleep(500);
  expect(h.store.outboxBodies().filter((body) => body.includes('Нет событий'))).toHaveLength(1);
  expect(alive(task?.pid ?? 0)).toBe(true);
  expect(taskByBody('silent-body')?.status).toBe('running');
});

it('жёсткий предел — дерево остановлено, failed', async () => {
  await setMode('tree');
  start({ claudeHardMs: 2500, idleMs: 60_000 });
  h.store.insertQueuedTask({ kind: 'claude', title: 'предел', body: 'tree-body', sessionKey: null });
  await waitFor(() => existsSync(join(h.dir, 'pids.txt')));
  const [parent, child] = readPids();
  expect(parent).not.toBe(child);
  expect(parent! > 0 && child! > 0).toBe(true);
  await waitFor(() => !alive(parent!) && !alive(child!), 12_000);
  await waitFor(() => taskByBody('tree-body')?.status === 'failed');
  expect(h.store.outboxBodies().some((body) => body.includes('жёсткий предел'))).toBe(true);
});

it('Стоп завершает дерево', async () => {
  await setMode('tree');
  await connect();
  h.store.insertQueuedTask({ kind: 'claude', title: 'стоп', body: 'stop-body', sessionKey: null });
  start({ claudeHardMs: 60_000, idleMs: 60_000 });
  startIo();
  await untilPolling();
  await waitFor(() => existsSync(join(h.dir, 'pids.txt')));
  const [parent, child] = readPids();
  expect(alive(parent!)).toBe(true);
  expect(alive(child!)).toBe(true);
  textUpdate(LABEL_STOP);
  await waitFor(() => h.fake!.sent.some((message) => message.text.includes('Остановить')));
  const ask = h.fake!.sent.find((message) => message.text.includes('Остановить'));
  callbackUpdate(ask?.button?.data ?? '');
  await waitFor(() => !alive(parent!) && !alive(child!));
  await waitFor(() => taskByBody('stop-body')?.status === 'cancelled');
  expect(taskByBody('stop-body')?.status).not.toBe('failed');
});

it('падение моста: interrupted, задача не запускается сама', async () => {
  h.sleeper = Bun.spawn([process.execPath, h.script, '--sleep'], {
    cwd: h.dir,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  const id = h.store.insertQueuedTask({ kind: 'claude', title: 'обрыв', body: 'crash-me', sessionKey: null });
  expect(h.store.beginRun(id)).toBe(true);
  expect(h.store.setPidIfRunning(id, h.sleeper.pid)).toBe(true);
  await interruptRunning(h.store);
  await waitFor(() => !alive(h.sleeper!.pid));
  expect(h.store.taskById(id)?.status).toBe('interrupted');
  expect(h.store.taskById(id)?.pid).toBeNull();
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: formatStartup(h.store.startupTasks()),
    envFile: h.envFile,
    session: null,
  });
  expect(h.store.outboxBodies().some((body) => body.includes('🔁 Повторить'))).toBe(true);
  start();
  await Bun.sleep(400);
  expect(existsSync(join(h.dir, 'runs.log'))).toBe(false);
  expect(h.store.taskById(id)?.status).toBe('interrupted');
});

it('Повторить запускает ровно один раз', async () => {
  h.sleeper = Bun.spawn([process.execPath, h.script, '--sleep'], {
    cwd: h.dir,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'ignore',
  });
  const id = h.store.insertQueuedTask({ kind: 'claude', title: 'Обрыв', body: 'retry-me', sessionKey: null });
  expect(h.store.beginRun(id)).toBe(true);
  expect(h.store.setPidIfRunning(id, h.sleeper.pid)).toBe(true);
  await interruptRunning(h.store);
  await waitFor(() => !alive(h.sleeper!.pid));
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: formatStartup(h.store.startupTasks()),
    envFile: h.envFile,
    session: null,
  });
  await connect();
  start();
  startIo();
  await untilPolling();
  await waitFor(() => h.fake!.sent.some((message) => message.button?.text === LABEL_RETRY));
  expect(existsSync(join(h.dir, 'runs.log'))).toBe(false);
  const button = h.fake!.sent.find((message) => message.button?.text === LABEL_RETRY);
  callbackUpdate(button?.button?.data ?? '');
  await waitFor(() => existsSync(join(h.dir, 'runs.log')) && readFileSync(join(h.dir, 'runs.log'), 'utf8') === 'retry-me\n');
  await waitFor(() => h.store.taskById(id)?.status === 'done');
  callbackUpdate(button?.button?.data ?? '');
  await Bun.sleep(400);
  expect(readFileSync(join(h.dir, 'runs.log'), 'utf8')).toBe('retry-me\n');
  expect(h.store.auditLines().filter((line) => line.startsWith('command: retry id='))).toHaveLength(1);
  expect(h.store.listTasks().filter((task) => task.body === 'retry-me')).toHaveLength(1);
});

it('грязный клон — отказ', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  await Bun.write(join(clone, 'extra.txt'), 'dirty\n');
  submitGrokJob(h.store, { title: 'грязь', body: 'dirty-job', model: 'grok-test', workspace: clone });
  start();
  await waitFor(() => taskByBody('dirty-job')?.status === 'failed');
  expect(h.store.outboxBodies().some((body) => body.includes('грязный'))).toBe(true);
  expect(existsSync(join(clone, 'argv.json'))).toBe(false);
  expect(existsSync(join(clone, 'runs.log'))).toBe(false);
});

it('клон отстал от main — отказ', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  await Bun.write(join(clone, 'file.txt'), 'b\n');
  await git(clone, ['add', 'file.txt']);
  await git(clone, ['commit', '-m', 'second']);
  await git(clone, ['checkout', 'HEAD~1']);
  submitGrokJob(h.store, { title: 'отстал', body: 'behind-job', model: 'grok-test', workspace: clone });
  start();
  await waitFor(() => taskByBody('behind-job')?.status === 'failed');
  expect(h.store.outboxBodies().some((body) => body.includes('отстал от main'))).toBe(true);
  expect(h.store.outboxBodies().some((body) => body.includes('грязный'))).toBe(false);
  expect(existsSync(join(clone, 'argv.json'))).toBe(false);
});

it('журнал не превышает предел', async () => {
  const ancient = join(h.logs, 'ancient.log');
  await Bun.write(ancient, 'old-log');
  const longAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  utimesSync(ancient, longAgo, longAgo);
  pruneLogs(h.logs, { maxBytes: 10_000_000, maxAgeMs: LOG_MAX_AGE_MS }, null);
  expect(existsSync(ancient)).toBe(false);

  await Bun.write(join(h.logs, 'prior.log'), 'p'.repeat(8000));
  await setMode('flood');
  start({ logMaxBytes: 600, logMaxAgeMs: LOG_MAX_AGE_MS });
  h.store.insertQueuedTask({ kind: 'claude', title: 'журнал', body: 'flood-body', sessionKey: null });
  await waitFor(() => taskByBody('flood-body')?.status === 'done');
  expect(dirSize(h.logs)).toBeLessThanOrEqual(600);
  expect(existsSync(join(h.logs, 'prior.log'))).toBe(false);
  const texts = readdirSync(h.logs).map((name) => readFileSync(join(h.logs, name), 'utf8'));
  expect(texts.some((text) => text.includes('x'))).toBe(true);
});

it('сессия в редакторе — только после подтверждения', async () => {
  const transcript = join(h.dir, 'transcript.jsonl');
  await Bun.write(transcript, '{}\n');
  h.store.insertSession({
    source: 'manual',
    sessionKey: 'sess-edit',
    transcriptPath: transcript,
    title: 'В редакторе',
  });
  h.store.insertQueuedTask({
    kind: 'resume',
    title: 'продолжение',
    body: 'edit-me',
    sessionKey: 'sess-edit',
  });
  await connect();
  start();
  startIo();
  await untilPolling();
  await waitFor(() => h.fake!.sent.some((message) => message.text.includes('открыта в редакторе')));
  expect(existsSync(join(h.dir, 'runs.log'))).toBe(false);
  expect(taskByBody('edit-me')?.status).toBe('queued');
  const ask = h.fake!.sent.find((message) => message.text.includes('открыта в редакторе'));
  expect(ask?.button?.text).toBe('Да');
  callbackUpdate(ask?.button?.data ?? '');
  await waitFor(() => existsSync(join(h.dir, 'runs.log')));
  expect(readFileSync(join(h.dir, 'runs.log'), 'utf8')).toBe('edit-me\n');
  await waitFor(() => taskByBody('edit-me')?.status === 'done');

  const stale = new Date(Date.now() - 5 * 60 * 1000);
  utimesSync(transcript, stale, stale);
  h.store.insertQueuedTask({
    kind: 'resume',
    title: 'старый журнал',
    body: 'edit-old',
    sessionKey: 'sess-edit',
  });
  await waitFor(() => existsSync(join(h.dir, 'runs.log')) && readFileSync(join(h.dir, 'runs.log'), 'utf8').includes('edit-old\n'));
  expect(h.fake!.sent.filter((message) => message.text.includes('открыта в редакторе'))).toHaveLength(1);
});

it('команда .cmd и отказ на модели с символами оболочки', async () => {
  const args = ['--print', '--output-format', 'stream-json', '--model', 'grok-4'];
  expect(withRuntime('C:\\Tools\\agent.cmd', args, 'win32')).toEqual(['cmd.exe', '/d', '/s', '/c', 'C:\\Tools\\agent.cmd', ...args]);
  expect(withRuntime('agent.bat', args, 'win32')?.slice(0, 4)).toEqual(['cmd.exe', '/d', '/s', '/c']);
  expect(withRuntime('agent.exe', args, 'win32')).toEqual(['agent.exe', ...args]);
  expect(withRuntime('agent.cmd', args, 'linux')).toEqual(['agent.cmd', ...args]);
  expect(agentLaunchArgs('grok-4')).toEqual(args);
  expect(agentLaunchArgs('grok-4&calc')).toBeNull();
  expect(agentLaunchArgs('a|b')).toBeNull();
  expect(agentLaunchArgs('say "hi"')).toBeNull();

  submitGrokJob(h.store, { title: 'оболочка', body: 'bad-model', model: 'grok-4&calc', workspace: h.dir });
  start();
  await waitFor(() => taskByBody('bad-model')?.status === 'failed');
  expect(h.store.outboxBodies().some((body) => body.includes('модель не принята'))).toBe(true);
  expect(existsSync(join(h.dir, 'argv.json'))).toBe(false);
  expect(existsSync(join(h.dir, 'runs.log'))).toBe(false);
});

it('токены Claude и Cursor: вход, кеш и выход', async () => {
  const claude = parseStreamLine(
    '{"type":"result","subtype":"success","usage":{"input_tokens":2,"cache_creation_input_tokens":12000,"cache_read_input_tokens":34000,"output_tokens":150}}',
  );
  expect(claude).toEqual({
    sessionId: null,
    tool: null,
    inputTokens: 2,
    cacheTokens: 46000,
    outputTokens: 150,
    usageIsTotal: true,
  });
  const cursor = parseStreamLine(
    '{"type":"result","subtype":"success","usage":{"inputTokens":3,"outputTokens":4,"cacheReadTokens":8000,"cacheWriteTokens":100}}',
  );
  expect(cursor).toEqual({
    sessionId: null,
    tool: null,
    inputTokens: 3,
    cacheTokens: 8100,
    outputTokens: 4,
    usageIsTotal: true,
  });

  await setMode('claude-usage');
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'токены', body: 'usage-body', sessionKey: null });
  await waitFor(() => taskByBody('usage-body')?.status === 'done');
  const session = h.store.listSessionViews().find((item) => item.model === 'claude');
  expect(session?.inputTokens).toBe(2);
  expect(session?.cacheTokens).toBe(46000);
  expect(session?.outputTokens).toBe(150);
  h.store.insertSession({
    source: 'manual',
    sessionKey: 'cursor-1',
    transcriptPath: null,
    title: 'cursor',
    model: 'grok',
    inputTokens: cursor?.inputTokens,
    cacheTokens: cursor?.cacheTokens,
    outputTokens: cursor?.outputTokens,
  });
  const text = collectProgress(h.store, join(h.dir, 'PROGRESS.md'), h.dir, Date.now());
  expect(text).toContain('Claude вход 2, кеш 46000, выход 150');
  expect(text).toContain('Grok вход 3, кеш 8100, выход 4');
  expect(text.split('\n').every((line) => line.length <= 80)).toBe(true);
});

it('DEV_TG_AGENT_BIN не задан — agent.cmd из LOCALAPPDATA', () => {
  const base = join(h.dir, 'localapp');
  const bin = join(base, 'cursor-agent', 'agent.cmd');
  mkdirSync(join(base, 'cursor-agent'), { recursive: true });
  expect(resolveAgentBin({ LOCALAPPDATA: base }, existsSync)).toBe('');
  writeFileSync(bin, '');
  expect(resolveAgentBin({ LOCALAPPDATA: base }, existsSync)).toBe(bin);
  expect(resolveAgentBin({ LOCALAPPDATA: base, DEV_TG_AGENT_BIN: '' }, existsSync)).toBe(bin);
  expect(resolveAgentBin({ DEV_TG_AGENT_BIN: 'C:\\Tools\\agent.cmd', LOCALAPPDATA: base }, existsSync)).toBe(
    'C:\\Tools\\agent.cmd',
  );
});

it('выход ≠ 0 без итога — сообщение и кнопка Продолжить', async () => {
  await setMode('fail');
  await connect();
  start();
  startIo();
  h.store.insertQueuedTask({ kind: 'claude', title: 'сбой', body: 'fail-body', sessionKey: null });
  await waitFor(() => h.fake!.sent.some((message) => message.text.includes('упал')));
  const sent = h.fake!.sent.find((message) => message.text.includes('упал'));
  expect(sent?.text).toContain('код выхода 1');
  expect(sent?.text).toContain('Claude');
  expect(sent?.text).toContain('сбой');
  expect(sent?.button?.text).toBe(LABEL_CONTINUE);
  expect(taskByBody('fail-body')?.status).toBe('failed');
});

it('упавший Grok сообщает о себе, даже если за это время сработал Stop-хук Claude', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone, 'hold-fail');
  submitGrokJob(h.store, { title: 'чужой хук', body: 'grok-hook', model: 'grok-test', workspace: clone });
  start();
  await waitFor(() => existsSync(join(clone, 'stdin.txt')));
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: 'Итог другой сессии',
    envFile: h.envFile,
    session: { source: 'hook', sessionKey: 'sess-other', transcriptPath: null },
  });
  writeFileSync(join(clone, 'go-grok-hook'), '1');
  await waitFor(() => h.store.outboxBodies().some((body) => body.includes('упал') && body.includes('Grok')));
  expect(taskByBody('grok-hook')?.status).toBe('failed');
});

it('код 0 и итог Stop-хука — без второго сообщения', async () => {
  await setMode('hold');
  start();
  h.store.insertQueuedTask({ kind: 'claude', title: 'хук', body: 'hook-body', sessionKey: null });
  await waitFor(() => taskByBody('hook-body')?.status === 'running');
  enqueueOutgoing(h.store, {
    chatId: h.chatId,
    text: 'Итог хука',
    envFile: h.envFile,
    session: { source: 'hook', sessionKey: 'sess-hook', transcriptPath: null },
  });
  writeFileSync(join(h.dir, 'go-hook-body'), '1');
  await waitFor(() => taskByBody('hook-body')?.status === 'done');
  const bodies = h.store.outboxBodies();
  expect(bodies.filter((body) => body.includes('Итог хука'))).toHaveLength(1);
  expect(bodies.some((body) => body.includes('упал'))).toBe(false);
  expect(bodies.some((body) => body.includes('начал и закончил'))).toBe(false);
  expect(bodies).toHaveLength(1);
});

it('заявка Grok — короткое начал и закончил', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  submitGrokJob(h.store, { title: 'заявка', body: 'grok-done', model: 'grok-test', workspace: clone });
  start();
  await waitFor(() => h.store.outboxBodies().some((body) => body.includes('начал и закончил')));
  const finished = h.store.outboxBodies().filter((body) => body.includes('начал и закончил'));
  expect(finished).toHaveLength(1);
  expect(finished[0]).toContain('начал');
  expect(finished[0]).toContain('закончил');
  expect(h.store.outboxBodies().some((body) => body.includes('упал'))).toBe(false);
});

it('красный тест — возврат Grok без пробуждения Claude', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  const id = submitGrokJob(h.store, { title: 'красный', body: 'red-job', model: 'grok-test', workspace: clone });
  let calls = 0;
  start({
    gate: async () => {
      calls += 1;
      await setModeAt(clone, 'silent');
      return { ok: false, summary: 'Проверка: не пройдена\n- тест: красный (red.spec.ts)', treeHash: null, exitCode: 1 };
    },
  });
  await waitFor(() => calls === 1 && h.store.taskById(id)?.gateRounds === 1 && h.store.taskById(id)?.status === 'running');
  expect(h.store.listTasks().some((task) => task.kind === 'claude')).toBe(false);
  await Bun.sleep(400);
  expect(calls).toBe(1);
  expect(h.store.listTasks().some((task) => task.kind === 'claude')).toBe(false);
});

it('третий провал — пробуждение', async () => {
  const clone = join(h.dir, 'clone');
  await initRepo(clone);
  const id = submitGrokJob(h.store, { title: 'три', body: 'third-job', model: 'grok-test', workspace: clone });
  let calls = 0;
  start({
    gate: async () => {
      calls += 1;
      return { ok: false, summary: 'Проверка: не пройдена\n- тест: красный (red.spec.ts)', treeHash: null, exitCode: 1 };
    },
  });
  await waitFor(() => calls >= 3 && h.store.listTasks().some((task) => task.kind === 'claude'), 20_000);
  expect(calls).toBe(3);
  expect(h.store.taskById(id)?.status).toBe('failed');
  expect(h.store.taskById(id)?.gateRounds).toBe(3);
  const claude = h.store.listTasks().find((task) => task.kind === 'claude');
  expect(claude?.body).toContain('не прошла проверку 3 раза');
  expect(claude?.body).toContain('красный');
  await Bun.sleep(400);
  expect(calls).toBe(3);
});

it('на тысяче кусков каталог читается дважды', () => {
  let at = 1_700_000_000_000;
  const sink = openLogSink(h.logs, join(h.logs, 'burst.log'), { maxBytes: 50_000_000, maxAgeMs: LOG_MAX_AGE_MS }, () => at);
  const chunk = new Uint8Array([120]);
  for (let i = 0; i < 1000; i++) sink.add(chunk);
  expect(sink.scans).toBe(1);
  sink.finish();
  expect(sink.scans).toBe(2);
});
