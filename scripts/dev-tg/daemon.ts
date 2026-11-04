/**
 * Постоянный процесс моста (ADR-0047, п. 3 и 7): один порт на 127.0.0.1,
 * опрос, отправитель очереди, сообщение при старте. В production не запускается.
 *
 *   bun run dev:tg
 *   bun run dev:tg:install
 *   bun run dev:tg:uninstall
 */
import { rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findClaudeBin } from './claude-runner';
import { resolveAgentBin } from './grok-runner';
import { enqueueOutgoing, startOutboxSender } from './outbox';
import { discardStartupUpdates, startPoller } from './poller';
import { interruptRunning, startScheduler } from './scheduler';
import { type StartupTasks, type TaskBrief, envFilePath, openStore, repoRoot, statePath, type DevTgStore } from './store';
import { DevTelegram } from './telegram';

const TASK_NAME = 'ReflexDevTg';
const DEFAULT_PORT = 47632;

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function readPort(): number | null {
  const raw = process.env.DEV_TG_PORT;
  if (!raw) return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) return null;
  return port;
}

function taskLine(empty: string, label: string, items: TaskBrief[]): string {
  if (items.length === 0) return empty;
  return `${label}: ${items.map((item) => `#${item.id} ${item.title}`).join('; ')}`;
}

/** Текст старта. running → interrupted делает interruptRunning до этого вызова. */
export function formatStartup(tasks: StartupTasks, skipped = 0): string {
  const lines = [
    'Мост запущен.',
    taskLine('Прерванных задач нет.', 'Прервано', tasks.interrupted),
    taskLine('Очередь пуста.', 'В очереди', tasks.queued),
  ];
  if (tasks.running.length > 0) lines.push(taskLine('', 'Ещё числятся выполняемыми', tasks.running));
  if (tasks.interrupted.length > 0) lines.push('🔁 Повторить');
  if (skipped > 0) {
    lines.push(`Не выполнено сообщений, присланных пока мост был выключен: ${skipped}`);
  }
  return lines.join('\n');
}

function xmlEscape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function windowsUser(): string | null {
  const user = process.env.USERNAME;
  if (!user) return null;
  return process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${user}` : user;
}

async function runSchtasks(args: string[]): Promise<number> {
  const child = Bun.spawn(['schtasks', ...args], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    console.error(`dev-tg: schtasks exited ${code}`);
    const text = `${stdout}\n${stderr}`.trim();
    if (text) console.error(text);
  }
  return code;
}

/** Задача планировщика на вход в систему. В XML нет токена: процесс сам читает .env из каталога. */
async function install(): Promise<number> {
  if (process.platform !== 'win32') {
    console.error('dev-tg: the scheduled task is Windows-only');
    return 1;
  }
  const user = windowsUser();
  const command = xmlEscape(process.execPath);
  const script = xmlEscape(fileURLToPath(new URL('./daemon.ts', import.meta.url)));
  const workdir = xmlEscape(repoRoot());
  const principal = user
    ? `<UserId>${xmlEscape(user)}</UserId><LogonType>InteractiveToken</LogonType>`
    : '<LogonType>InteractiveToken</LogonType>';
  const xml = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Мост разработки Рефлекс в Telegram</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>
  <Principals>
    <Principal id="Author">${principal}<RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${command}</Command>
      <Arguments>${script}</Arguments>
      <WorkingDirectory>${workdir}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
  const xmlPath = join(tmpdir(), `reflex-dev-tg-${process.pid}.xml`);
  writeFileSync(xmlPath, `\uFEFF${xml}`, { encoding: 'utf16le' });
  try {
    return await runSchtasks(['/Create', '/TN', TASK_NAME, '/XML', xmlPath, '/F']);
  } finally {
    rmSync(xmlPath, { force: true });
  }
}

async function uninstall(): Promise<number> {
  if (process.platform !== 'win32') {
    console.error('dev-tg: the scheduled task is Windows-only');
    return 1;
  }
  return runSchtasks(['/Delete', '/TN', TASK_NAME, '/F']);
}

async function runDaemon(): Promise<number> {
  if (process.env.NODE_ENV === 'production') {
    console.error('dev-tg: refused in production');
    return 1;
  }
  const port = readPort();
  if (port === null) {
    console.error('dev-tg: DEV_TG_PORT is invalid');
    return 1;
  }

  const server = bindPort(port);
  if (!server) {
    console.error('dev-tg: port is busy, another bridge is running');
    return 1;
  }
  let store: DevTgStore | null = null;
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const ready = process.env.DEV_TG_READY_FILE;
    if (ready) writeFileSync(ready, `${server.port}\n`);
    console.log(`dev-tg: listening 127.0.0.1:${server.port}`);

    store = openStore(statePath());
    await interruptRunning(store);
    const token = process.env.DEV_TG_BOT_TOKEN ?? '';
    const chatId = process.env.DEV_NOTIFY_TG_CHAT_ID ?? '';
    if (!token || !chatId) {
      console.error('dev-tg: DEV_TG_BOT_TOKEN or DEV_NOTIFY_TG_CHAT_ID is not set');
      await abortableWait(controller.signal);
      return 0;
    }
    const telegram = new DevTelegram({
      token,
      baseUrl: process.env.DEV_TG_API_BASE || 'https://api.telegram.org',
      timeoutMs: intEnv('DEV_TG_TIMEOUT_MS', 15_000),
    });
    const retryBaseMs = intEnv('DEV_TG_RETRY_BASE_MS', 1000);
    const retryMaxMs = intEnv('DEV_TG_RETRY_MAX_MS', 60_000);
    let exitCode = 0;
    const pollingOptions = {
      store,
      telegram,
      chatId,
      signal: controller.signal,
      envFile: envFilePath(),
      progressFile: process.env.DEV_TG_PROGRESS_FILE || join(repoRoot(), 'docs', 'plan', 'PROGRESS.md'),
      cloneDir: process.env.DEV_TG_CLONE_DIR || process.env.DEV_TG_GROK_DIR || repoRoot(),
      retryBaseMs,
      retryMaxMs,
      conflictMs: intEnv('DEV_TG_CONFLICT_MS', 60_000),
      updatesTimeoutSeconds: intEnv('DEV_TG_UPDATES_TIMEOUT', 25),
      onStop: () => {
        exitCode = 1;
        controller.abort();
      },
    };
    const skipped = await discardStartupUpdates(pollingOptions);
    if (skipped < 0) return exitCode === 0 ? 1 : exitCode;
    try {
      enqueueOutgoing(store, {
        chatId,
        text: formatStartup(store.startupTasks(), skipped),
        envFile: envFilePath(),
        session: null,
      });
    } catch {
      console.error('dev-tg: startup message was not queued');
    }
    const polling = startPoller({ ...pollingOptions, discardOnStart: false }).done;
    const scheduler = startScheduler({
      store,
      signal: controller.signal,
      chatId,
      envFile: envFilePath(),
      workspace: repoRoot(),
      grokDir: process.env.DEV_TG_GROK_DIR || process.env.DEV_TG_CLONE_DIR || repoRoot(),
      logDir: process.env.DEV_TG_LOG_DIR || join(repoRoot(), '.cache', 'dev-tg', 'logs'),
      claudeBin: process.env.DEV_TG_CLAUDE_BIN || findClaudeBin(homedir()) || '',
      agentBin: resolveAgentBin(process.env),
      promptPath: fileURLToPath(new URL('./conductor-prompt.md', import.meta.url)),
    }).done;
    await Promise.all([
      startOutboxSender({
        store,
        telegram,
        signal: controller.signal,
        retryBaseMs,
        retryMaxMs,
        pollMs: intEnv('DEV_TG_POLL_MS', 250),
      }).done,
      polling,
      scheduler,
    ]);
    return exitCode;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    store?.close();
    await server.stop(true);
  }
}

/** Порт занят — null. HTTP, а не голый TCP: у Bun.listen несколько перегрузок, serve однозначен. */
function bindPort(port: number): ReturnType<typeof Bun.serve> | null {
  try {
    return Bun.serve({
      hostname: '127.0.0.1',
      port,
      fetch: () => new Response('dev-tg'),
    });
  } catch {
    return null;
  }
}

function abortableWait(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

async function main(): Promise<number> {
  const command = process.argv[2];
  if (command === 'install') return install();
  if (command === 'uninstall') return uninstall();
  if (command) {
    console.error('dev-tg: unknown command');
    return 1;
  }
  return runDaemon();
}

if (import.meta.main) {
  process.exit(await main());
}
