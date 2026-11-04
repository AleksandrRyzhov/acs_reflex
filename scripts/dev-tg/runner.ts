/**
 * Запуск исполнителя (ADR-0047, п. 4): массив аргументов, текст в stdin,
 * узкое окружение, разбор stream-json, журнал с пределом, сторож и остановка дерева.
 */
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export const LOG_MAX_BYTES = 200 * 1024 * 1024;
export const LOG_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Каталог журнала не перечитываем чаще. Размер активного файла ведём в памяти. */
export const LOG_SCAN_MS = 60_000;
export const IDLE_MS = 15 * 60 * 1000;
export const CLAUDE_HARD_MS = 60 * 60 * 1000;
export const GROK_HARD_MS = 120 * 60 * 1000;

/** PATH и каталоги пользователя и системы. Секреты и значения .env сюда не входят. */
const ALLOWED_ENV = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'SYSTEMDRIVE',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERNAME',
  'USER',
  'USERDOMAIN',
  'LOGNAME',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMW6432',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'COMMONPROGRAMW6432',
  'PUBLIC',
  'ALLUSERSPROFILE',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'LANGUAGE',
  'TERM',
  'SHELL',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_RUNTIME_DIR',
];

export function childEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const allowed = new Set(ALLOWED_ENV);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (!allowed.has(key.toUpperCase())) continue;
    env[key] = value;
  }
  return env;
}

/**
 * Скрипт — через bun. `.cmd`/`.bat` на Windows — только `cmd.exe /d /s /c`:
 * сам Bun такой файл не запускает. Остальное — как есть, без оболочки.
 */
export function withRuntime(bin: string, args: string[], platform: string = process.platform): string[] | null {
  if (!bin) return null;
  if (/\.(ts|tsx|js|mjs|cjs)$/i.test(bin)) return [process.execPath, bin, ...args];
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(bin)) return ['cmd.exe', '/d', '/s', '/c', bin, ...args];
  return [bin, ...args];
}

export interface StreamObservation {
  sessionId: string | null;
  tool: string | null;
  /** Вход без кеша. */
  inputTokens: number | null;
  /** cache_creation + cache_read, либо cacheWrite + cacheRead. */
  cacheTokens: number | null;
  outputTokens: number | null;
  /** usage события result — итог всего запуска, его не складывают с сообщениями. */
  usageIsTotal: boolean;
}

function blankObservation(): StreamObservation {
  return { sessionId: null, tool: null, inputTokens: null, cacheTokens: null, outputTokens: null, usageIsTotal: false };
}

/** Не JSON и пустая строка — null. Неизвестное событие не бросает исключение. */
export function parseStreamLine(line: string): StreamObservation | null {
  try {
    return readStreamLine(line);
  } catch {
    return blankObservation();
  }
}

export interface LogLimits {
  maxBytes: number;
  maxAgeMs: number;
}

/** Старые файлы удаляются, сумма оставшихся не больше предела. active не удаляется, а обрезается. */
export function pruneLogs(dir: string, limits: LogLimits, active: string | null): void {
  mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const entries: { path: string; mtime: number; size: number }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    let info;
    try {
      info = statSync(path);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    if (path !== active && now - info.mtimeMs > limits.maxAgeMs) {
      try {
        unlinkSync(path);
      } catch {
        // Файл занят — попробуем в следующий раз.
      }
      continue;
    }
    entries.push({ path, mtime: info.mtimeMs, size: info.size });
  }
  entries.sort((a, b) => a.mtime - b.mtime);
  let total = entries.reduce((sum, item) => sum + item.size, 0);
  for (const item of entries) {
    if (total <= limits.maxBytes) break;
    if (item.path === active) continue;
    try {
      unlinkSync(item.path);
      total -= item.size;
    } catch {
      // Ниже попробуем уложиться за счёт других файлов.
    }
  }
  if (!active) return;
  try {
    if (statSync(active).size > limits.maxBytes) capFile(active, limits.maxBytes);
  } catch {
    // Журнал ещё не создан.
  }
}

export interface RunOptions {
  command: string[];
  cwd: string;
  stdinText: string;
  env: NodeJS.ProcessEnv;
  logDir: string;
  logFileName: string;
  limits: LogLimits;
  idleMs: number;
  hardMs: number;
  signal: AbortSignal;
  onSpawn?: (pid: number) => void;
  onEvent?: (event: StreamObservation) => void;
  onIdle?: () => void;
}

export interface RunResult {
  exitCode: number | null;
  timedOut: boolean;
  sessionId: string | null;
  inputTokens: number;
  cacheTokens: number;
  outputTokens: number;
}

export interface LogSink {
  readonly scans: number;
  add(chunk: Uint8Array): void;
  finish(): void;
}

/** Каталог смотрим в начале, не чаще раза в минуту и в конце. Размер активного файла — в памяти. */
export function openLogSink(dir: string, file: string, limits: LogLimits, now: () => number = Date.now): LogSink {
  let scans = 0;
  let last = 0;
  let bytes = 0;
  const scan = (active: string | null, force: boolean): void => {
    const at = now();
    if (!force && last !== 0 && at - last < LOG_SCAN_MS) return;
    last = at;
    scans += 1;
    pruneLogs(dir, limits, active);
  };
  scan(null, true);
  return {
    get scans() {
      return scans;
    },
    add(chunk: Uint8Array): void {
      try {
        appendFileSync(file, chunk);
        bytes += chunk.byteLength;
        if (bytes > limits.maxBytes) {
          capFile(file, limits.maxBytes);
          bytes = limits.maxBytes;
        }
      } catch {
        // Журнал не должен ронять задачу.
      }
      scan(file, false);
    },
    finish(): void {
      scan(file, true);
    },
  };
}

export async function runProcess(options: RunOptions): Promise<RunResult> {
  const command = options.command;
  const proc = Bun.spawn(command, {
    cwd: options.cwd,
    env: childEnv(options.env),
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    ...(process.platform === 'win32' ? {} : { detached: true }),
  });
  const pid = proc.pid;
  if (options.onSpawn) options.onSpawn(pid);

  const sink = proc.stdin;
  if (sink && typeof sink !== 'number') {
    try {
      sink.write(options.stdinText);
      await sink.end();
    } catch {
      // Процесс уже закрыл ввод.
    }
  }

  const logFile = join(options.logDir, options.logFileName);
  const log = openLogSink(options.logDir, logFile, options.limits);
  const state = {
    lastEvent: Date.now(),
    warned: false,
    timedOut: false,
    sessionId: null as string | null,
    input: 0,
    cache: 0,
    output: 0,
    sawTotal: false,
  };

  const idleEvery = Math.min(1000, Math.max(20, Math.floor(options.idleMs / 4)));
  const idleTimer = setInterval(() => {
    if (state.warned) return;
    if (Date.now() - state.lastEvent < options.idleMs) return;
    state.warned = true;
    options.onIdle?.();
  }, idleEvery);
  const hardTimer = setTimeout(() => {
    state.timedOut = true;
    void killTree(pid);
  }, options.hardMs);
  const onAbort = (): void => {
    void killTree(pid);
  };
  if (options.signal.aborted) onAbort();
  else options.signal.addEventListener('abort', onAbort);

  const onChunk = (chunk: Uint8Array): void => {
    log.add(chunk);
  };
  const onLine = (line: string): void => {
    const event = parseStreamLine(line);
    if (!event) return;
    state.lastEvent = Date.now();
    if (event.sessionId) state.sessionId = event.sessionId;
    const hasUsage = event.inputTokens !== null || event.cacheTokens !== null || event.outputTokens !== null;
    if (event.usageIsTotal && hasUsage) {
      state.input = event.inputTokens ?? 0;
      state.cache = event.cacheTokens ?? 0;
      state.output = event.outputTokens ?? 0;
      state.sawTotal = true;
    } else if (!state.sawTotal) {
      state.input += event.inputTokens ?? 0;
      state.cache += event.cacheTokens ?? 0;
      state.output += event.outputTokens ?? 0;
    }
    options.onEvent?.(event);
  };

  let exitCode: number | null = null;
  try {
    await Promise.all([
      drain(proc.stdout, true, onChunk, onLine),
      drain(proc.stderr, false, onChunk, onLine),
    ]);
    exitCode = await proc.exited;
  } catch (error) {
    void killTree(pid);
    throw error;
  } finally {
    log.finish();
    clearInterval(idleTimer);
    clearTimeout(hardTimer);
    options.signal.removeEventListener('abort', onAbort);
  }
  return {
    exitCode,
    timedOut: state.timedOut,
    sessionId: state.sessionId,
    inputTokens: state.input,
    cacheTokens: state.cache,
    outputTokens: state.output,
  };
}

/** Windows — taskkill /T /F. Linux — группа процессов (процесс запущен с detached). */
export async function killTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  try {
    if (process.platform === 'win32') {
      const killer = Bun.spawn(['taskkill', '/PID', String(pid), '/T', '/F'], {
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
      });
      await killer.exited;
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Уже завершился.
      }
    }
  } catch {
    // Остановка не должна ронять мост.
  }
}

function readStreamLine(line: string): StreamObservation | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const obj = asRecord(value);
  if (!obj) return blankObservation();
  const type = asString(obj.type);
  const subtype = asString(obj.subtype);
  const init = type === 'init' || subtype === 'init';
  const usage = readUsage(obj);
  return {
    sessionId: init ? clip(asString(obj.session_id) ?? asString(obj.sessionId), 128) : null,
    tool: clip(toolName(obj), 60),
    inputTokens: usage.input,
    cacheTokens: usage.cache,
    outputTokens: usage.output,
    usageIsTotal: type === 'result',
  };
}

function toolName(obj: Record<string, unknown>): string | null {
  const type = asString(obj.type);
  if (type === 'tool_use' || type === 'tool_call') {
    const named = asString(obj.name) ?? asString(obj.tool_name);
    if (named) return named;
  }
  const nested = asRecord(obj.tool_call);
  if (nested) {
    const named = asString(nested.name);
    if (named) return named;
    for (const key of Object.keys(nested)) {
      if (key === 'args' || key === 'input' || key === 'result') continue;
      return key;
    }
  }
  const message = asRecord(obj.message);
  const content = message?.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    const rec = asRecord(block);
    if (!rec) continue;
    if (rec.type !== 'tool_use' && rec.type !== 'tool_call') continue;
    const named = asString(rec.name);
    if (named) return named;
  }
  return null;
}

function readUsage(obj: Record<string, unknown>): { input: number | null; cache: number | null; output: number | null } {
  const message = asRecord(obj.message);
  const usage = asRecord(obj.usage) ?? (message ? asRecord(message.usage) : null);
  if (!usage) return { input: null, cache: null, output: null };
  const created = countField(usage, 'cache_creation_input_tokens', 'cacheWriteTokens');
  const read = countField(usage, 'cache_read_input_tokens', 'cacheReadTokens');
  const parts = [created, read].filter((value): value is number => value !== null);
  return {
    input: countField(usage, 'input_tokens', 'inputTokens'),
    cache: parts.length === 0 ? null : parts.reduce((sum, value) => sum + value, 0),
    output: countField(usage, 'output_tokens', 'outputTokens'),
  };
}

/** snake_case Claude и camelCase Cursor. Если есть оба — берём первое, не суммируем. */
function countField(usage: Record<string, unknown>, snake: string, camel: string): number | null {
  if (Object.prototype.hasOwnProperty.call(usage, snake)) {
    const value = asCount(usage[snake]);
    if (value !== null) return value;
  }
  if (Object.prototype.hasOwnProperty.call(usage, camel)) return asCount(usage[camel]);
  return null;
}

function asCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function clip(value: string | null, max: number): string | null {
  if (!value) return null;
  return value.length > max ? value.slice(0, max) : value;
}

function capFile(path: string, maxBytes: number): void {
  const bytes = readFileSync(path);
  if (bytes.byteLength <= maxBytes) return;
  writeFileSync(path, bytes.subarray(bytes.byteLength - maxBytes));
}

async function drain(
  stream: ReadableStream<Uint8Array> | number | null | undefined,
  parse: boolean,
  onChunk: (chunk: Uint8Array) => void,
  onLine: (line: string) => void,
): Promise<void> {
  if (!stream || typeof stream === 'number') return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      onChunk(next.value);
      if (!parse) continue;
      buffer += decoder.decode(next.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    }
    if (parse) {
      buffer += decoder.decode();
      if (buffer.trim()) onLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}
