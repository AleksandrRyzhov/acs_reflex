/**
 * Очередь моста (ADR-0047, п. 4): один Claude и один Grok на каталог.
 * При старте running становятся interrupted, живые PID гасятся и сами не перезапускаются.
 */
import { statSync } from 'node:fs';
import { claudeCommand, readConductorPrompt } from './claude-runner';
import {
  GATE_ATTEMPTS,
  bodyAllowsDeps,
  gitRev,
  runGate,
  type GateResult,
} from './gate';
import { agentLaunchArgs, cloneGate, type CloneGate } from './grok-runner';
import { CONTINUE_MS, TEXT, allocateInput } from './menu';
import { enqueueOutgoing } from './outbox';
import {
  CLAUDE_HARD_MS,
  GROK_HARD_MS,
  IDLE_MS,
  LOG_MAX_AGE_MS,
  LOG_MAX_BYTES,
  killTree,
  runProcess,
  withRuntime,
  type RunResult,
} from './runner';
import type { DevTgStore, TaskDetail } from './store';

/** Журнал сессии менялся недавно — её ведут в редакторе. */
export const EDITOR_BUSY_MS = 2 * 60 * 1000;

export interface SchedulerOptions {
  store: DevTgStore;
  signal: AbortSignal;
  chatId: string;
  envFile: string;
  workspace: string;
  grokDir: string;
  logDir: string;
  claudeBin: string;
  agentBin: string;
  promptPath: string;
  env?: NodeJS.ProcessEnv;
  pollMs?: number;
  idleMs?: number;
  claudeHardMs?: number;
  grokHardMs?: number;
  logMaxBytes?: number;
  logMaxAgeMs?: number;
  /** Подмена проверки в тестах. Без неё — `gate.ts`. */
  gate?: (request: { dir: string; allowDeps: boolean; base: string | null }) => Promise<GateResult>;
}

/** Сначала гасим дерево, потом меняем статус: упали между шагами — следующий старт добьёт PID. */
export async function interruptRunning(store: DevTgStore): Promise<void> {
  const rows = store.runningProcesses();
  for (const row of rows) {
    if (row.pid !== null) await killTree(row.pid);
  }
  for (const row of rows) store.markInterrupted(row.id);
}

export function startScheduler(options: SchedulerOptions): { done: Promise<void> } {
  return { done: loop(options) };
}

async function loop(options: SchedulerOptions): Promise<void> {
  const inflight = new Set<Promise<void>>();
  let prompt = '';
  try {
    prompt = readConductorPrompt(options.promptPath);
  } catch {
    prompt = '';
  }
  while (!options.signal.aborted) {
    const claude = options.store.claimClaude(claudeBlocked(options));
    if (claude) track(inflight, launch(options, claude, prompt));
    for (const grok of options.store.claimGroks()) track(inflight, launch(options, grok, prompt));
    await sleep(options.pollMs ?? 250, options.signal);
  }
  await Promise.allSettled([...inflight]);
}

function track(set: Set<Promise<void>>, job: Promise<void>): void {
  set.add(job);
  void job.finally(() => set.delete(job));
}

function claudeBlocked(options: SchedulerOptions): number[] {
  const blocked: number[] = [];
  for (const task of options.store.listTasks()) {
    if (task.status !== 'queued') continue;
    if (task.kind !== 'claude' && task.kind !== 'resume') continue;
    if (editorBlocks(options, task.id, task.sessionKey)) blocked.push(task.id);
  }
  return blocked;
}

function editorBlocks(options: SchedulerOptions, taskId: number, sessionKey: string | null): boolean {
  if (!sessionKey) return false;
  if (options.store.getKv(`vscode_ok_${taskId}`) === '1') return false;
  const session = options.store.sessionByKey(sessionKey);
  if (!session?.transcriptPath) return false;
  let mtime = 0;
  try {
    mtime = statSync(session.transcriptPath).mtimeMs;
  } catch {
    return false;
  }
  if (Date.now() - mtime >= EDITOR_BUSY_MS) return false;
  askEditor(options, taskId, session.id);
  return true;
}

function askEditor(options: SchedulerOptions, taskId: number, sessionId: number): void {
  const key = `vscode_asked_${taskId}`;
  if (options.store.getKv(key)) return;
  options.store.transaction(() => {
    if (options.store.getKv(key)) return;
    options.store.setKv(key, '1');
    const expiresAt = new Date(Date.now() + CONTINUE_MS).toISOString();
    allocateInput(options.store, {
      chatId: options.chatId,
      action: 'vscode_yes',
      taskId,
      sessionId,
      expiresAt,
    });
    allocateInput(options.store, {
      chatId: options.chatId,
      action: 'vscode_no',
      taskId,
      sessionId,
      expiresAt,
    });
    options.store.insertOutbox(options.chatId, TEXT.editorAsk(taskId));
  });
}

async function launch(options: SchedulerOptions, task: TaskDetail, prompt: string): Promise<void> {
  const store = options.store;
  try {
    if (task.kind === 'grok' && agentLaunchArgs(task.model) === null) {
      store.finishIfRunning(task.id, 'failed', null);
      notify(options, TEXT.badModel(task.id));
      return;
    }
    if (task.kind === 'grok' && task.gateRounds === 0) {
      const gate = await cloneGate(task.workspace ?? options.grokDir);
      if (gate !== 'ok') {
        store.finishIfRunning(task.id, 'failed', null);
        notify(options, cloneMessage(gate, task.id));
        return;
      }
    }
    if (task.kind === 'grok') await rememberJob(store, task, task.workspace ?? options.grokDir);
    const command = commandFor(options, task, prompt);
    if (!command) {
      store.finishIfRunning(task.id, 'failed', null);
      const missingPrompt = (task.kind === 'claude' || task.kind === 'resume') && !prompt;
      notify(options, missingPrompt ? TEXT.noPrompt(task.id) : TEXT.noRunner(task.id));
      return;
    }
    let sessionId: string | null = task.sessionKey;
    const result = await runProcess({
      command,
      cwd: task.kind === 'grok' ? (task.workspace ?? options.grokDir) : options.workspace,
      stdinText: task.body,
      env: options.env ?? process.env,
      logDir: options.logDir,
      logFileName: `${task.id}-${Date.now()}.log`,
      limits: {
        maxBytes: options.logMaxBytes ?? LOG_MAX_BYTES,
        maxAgeMs: options.logMaxAgeMs ?? LOG_MAX_AGE_MS,
      },
      idleMs: options.idleMs ?? IDLE_MS,
      hardMs: task.kind === 'grok' ? (options.grokHardMs ?? GROK_HARD_MS) : (options.claudeHardMs ?? CLAUDE_HARD_MS),
      signal: options.signal,
      onSpawn: (pid) => {
        if (!store.setPidIfRunning(task.id, pid)) void killTree(pid);
      },
      onEvent: (event) => {
        if (event.tool) store.setKv(`tool:${task.id}`, event.tool);
        if (event.sessionId) {
          sessionId = event.sessionId;
          store.setTaskSessionKey(task.id, event.sessionId);
        }
      },
      onIdle: () => notify(options, TEXT.idleWarn(task.id)),
    });
    rememberSession(store, task, result, sessionId);
    if (options.signal.aborted) {
      store.markInterrupted(task.id);
      return;
    }
    if (result.timedOut) {
      store.finishIfRunning(task.id, 'failed', result.exitCode);
      notify(options, TEXT.hardStop(task.id));
      return;
    }
    const running = store.taskById(task.id);
    if (running?.status !== 'running') return;
    const code = result.exitCode ?? 1;
    if (code !== 0) {
      // Итог хука есть только у Claude: хук другой сессии не отменяет сообщение о падении Grok.
      const hooked = task.kind === 'claude' && running.startedAt ? store.hasHookSince(running.startedAt) : false;
      store.finishIfRunning(task.id, 'failed', code);
      if (!hooked) notifyFailure(options, task, code, sessionId);
      return;
    }
    if (task.kind === 'grok') {
      notify(options, TEXT.grokFinished(task.id));
      await settleGrok(options, task);
      return;
    }
    store.finishIfRunning(task.id, 'done', code);
  } catch {
    console.error('dev-tg: runner failed');
    if (options.signal.aborted) store.markInterrupted(task.id);
    else store.finishIfRunning(task.id, 'failed', null);
  }
}

function commandFor(options: SchedulerOptions, task: TaskDetail, prompt: string): string[] | null {
  if (task.kind === 'grok') {
    const resume = task.gateRounds > 0 ? task.sessionKey : null;
    const args = agentLaunchArgs(task.model, resume);
    if (!args) return null;
    return withRuntime(options.agentBin, args);
  }
  if (!prompt) return null;
  return claudeCommand(options.claudeBin, prompt, task.sessionKey);
}

function rememberSession(store: DevTgStore, task: TaskDetail, result: RunResult, sessionId: string | null): void {
  if (!sessionId && result.inputTokens === 0 && result.cacheTokens === 0 && result.outputTokens === 0) return;
  store.insertSession({
    source: 'manual',
    sessionKey: sessionId,
    transcriptPath: null,
    title: task.title,
    model: task.kind === 'grok' ? 'grok' : 'claude',
    inputTokens: result.inputTokens,
    cacheTokens: result.cacheTokens,
    outputTokens: result.outputTokens,
  });
}

async function rememberJob(store: DevTgStore, task: TaskDetail, dir: string): Promise<void> {
  if (!store.getKv(`job:${task.id}`)) store.setKv(`job:${task.id}`, task.body);
  if (store.getKv(`base:${task.id}`)) return;
  const sha = await gitRev(dir);
  if (sha) store.setKv(`base:${task.id}`, sha);
}

async function settleGrok(options: SchedulerOptions, task: TaskDetail): Promise<void> {
  const store = options.store;
  const dir = task.workspace ?? options.grokDir;
  const original = store.getKv(`job:${task.id}`) ?? task.body;
  let outcome: GateResult;
  try {
    const run =
      options.gate ??
      ((request: { dir: string; allowDeps: boolean; base: string | null }) =>
        runGate({
          dir: request.dir,
          allowDeps: request.allowDeps,
          base: request.base ?? undefined,
          signal: options.signal,
        }));
    outcome = await run({ dir, allowDeps: bodyAllowsDeps(original), base: store.getKv(`base:${task.id}`) });
  } catch {
    outcome = {
      ok: false,
      summary: 'Проверка: не пройдена\n- проверка не запустилась',
      treeHash: null,
      exitCode: 1,
    };
  }
  if (options.signal.aborted) {
    store.markInterrupted(task.id);
    return;
  }
  notify(options, outcome.summary);
  if (outcome.ok && outcome.treeHash) {
    if (store.passGate(task.id, outcome.treeHash)) wakeClaude(options, task, outcome.summary, true);
    return;
  }
  const round = store.failGate(task.id, `${original}\n\n${outcome.summary}`, GATE_ATTEMPTS);
  if (round === 'giveup') wakeClaude(options, task, outcome.summary, false);
}

function wakeClaude(options: SchedulerOptions, task: TaskDetail, summary: string, passed: boolean): void {
  const head = passed
    ? `Задача #${task.id} «${task.title}» прошла проверку.`
    : `Задача #${task.id} «${task.title}» не прошла проверку 3 раза.`;
  const tail = passed
    ? `Каталог: ${task.workspace ?? options.grokDir}\nПринятие: bun scripts/dev-tg/accept.ts ${task.id} <файл сообщения>\nЧитай в первую очередь рискованные файлы из сводки.`
    : 'Проверка исчерпала 3 круга. Разбери сводку.';
  options.store.insertQueuedTask({
    kind: 'claude',
    title: passed ? `Приёмка #${task.id}` : `Проверка #${task.id}`,
    body: `${head}\n${summary}\n${tail}`,
    sessionKey: null,
    workspace: null,
  });
}

function notifyFailure(options: SchedulerOptions, task: TaskDetail, code: number, sessionKey: string | null): void {
  const who = task.kind === 'grok' ? 'Grok' : 'Claude';
  const title = (task.title.split('\n')[0] ?? '').slice(0, 80);
  try {
    enqueueOutgoing(options.store, {
      chatId: options.chatId,
      text: TEXT.runnerFailed(task.id, who, title, code),
      envFile: options.envFile,
      session: sessionKey
        ? {
            source: 'manual',
            sessionKey,
            transcriptPath: null,
            model: task.kind === 'grok' ? 'grok' : 'claude',
          }
        : null,
    });
  } catch {
    console.error('dev-tg: notice was not queued');
  }
}

function cloneMessage(gate: CloneGate, id: number): string {
  if (gate === 'dirty') return TEXT.dirtyClone(id);
  if (gate === 'behind') return TEXT.behindClone(id);
  return TEXT.unequalClone(id);
}

function notify(options: SchedulerOptions, text: string): void {
  try {
    enqueueOutgoing(options.store, {
      chatId: options.chatId,
      text,
      envFile: options.envFile,
      session: null,
    });
  } catch {
    console.error('dev-tg: notice was not queued');
  }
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
