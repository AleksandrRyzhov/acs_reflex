import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { StageRole } from './task-store';

export interface CodexRunInput {
  readonly worktreePath: string;
  /** Dedicated CODEX_HOME. It must contain only the agent account's Codex auth/config, never ACS secrets. */
  readonly codexHome: string;
  readonly stateDirectory: string;
  readonly role: StageRole;
  readonly prompt: string;
  readonly timeoutMs?: number;
}

export interface CodexRunResult {
  readonly exitCode: number;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly finalMessage: string | null;
}

const WRITE_ROLES = new Set<StageRole>(['test_engineer', 'implementation', 'integration']);
const MAX_FINAL_MESSAGE = 100_000;
const DEFAULT_TIMEOUT_MS = 20 * 60_000;

/**
 * Codex CLI adapter. Model-generated shell commands run under Codex's native
 * OS sandbox; this process never enables network access, full filesystem access,
 * user MCP servers, or approval bypass flags.
 */
export async function runCodexStage(input: CodexRunInput): Promise<CodexRunResult> {
  if (!input.prompt.trim() || input.prompt.length > 100_000) throw new Error('prompt must be non-empty and at most 100 KB');
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 30 * 60_000) {
    throw new Error('timeoutMs must be between 1000 and 1800000');
  }

  const worktree = await assertGitWorktree(input.worktreePath);
  const codexHome = await assertPrivateDirectory(input.codexHome);
  if (isWithin(worktree, codexHome) || isWithin(codexHome, worktree)) {
    throw new Error('CODEX_HOME and worktree must be separate directories');
  }

  const stateDirectory = resolve(input.stateDirectory);
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await chmod(stateDirectory, 0o700);
  const stateReal = await (await import('node:fs/promises')).realpath(stateDirectory);
  if (isWithin(worktree, stateReal)) throw new Error('Harness state directory must be outside the agent worktree');

  const executable = Bun.which('codex');
  if (!executable) throw new Error('Codex CLI is not installed or not available on PATH');

  const outputPath = resolve(stateReal, `codex-${randomUUID()}.md`);
  const args = buildCodexArgs(worktree, outputPath, input.role);
  const env = isolatedEnvironment(codexHome, executable);
  const startedAt = performance.now();
  const child = Bun.spawn([executable, ...args], {
    cwd: worktree,
    env,
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: 'ignore',
  });

  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, timeoutMs);

  try {
    child.stdin.write(input.prompt);
    child.stdin.end();
    const exitCode = await child.exited;
    const finalMessage = await readFile(outputPath, 'utf8').catch(() => null);
    return {
      exitCode,
      timedOut,
      durationMs: Math.round(performance.now() - startedAt),
      finalMessage: finalMessage === null ? null : redact(finalMessage.slice(0, MAX_FINAL_MESSAGE)),
    };
  } finally {
    clearTimeout(timeout);
    await rm(outputPath, { force: true });
  }
}

export function buildCodexArgs(worktree: string, outputPath: string, role: StageRole): string[] {
  const sandbox = WRITE_ROLES.has(role) ? 'workspace-write' : 'read-only';
  return [
    'exec',
    '--cd', worktree,
    '--sandbox', sandbox,
    '--ask-for-approval', 'never',
    '--ignore-user-config',
    '--ephemeral',
    '--json',
    '--output-last-message', outputPath,
    '-',
  ];
}

async function assertGitWorktree(path: string): Promise<string> {
  const worktree = await (await import('node:fs/promises')).realpath(path);
  const marker = await stat(resolve(worktree, '.git')).catch(() => null);
  if (!marker?.isFile()) throw new Error('Codex must run inside a dedicated git worktree, not the main checkout');
  return worktree;
}

async function assertPrivateDirectory(path: string): Promise<string> {
  const directory = await (await import('node:fs/promises')).realpath(path);
  const info = await stat(directory);
  if (!info.isDirectory()) throw new Error('CODEX_HOME must be a directory');
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) {
    throw new Error('CODEX_HOME must have owner-only permissions (0700); it must not be shared');
  }
  return directory;
}

function isolatedEnvironment(codexHome: string, executable: string): Record<string, string> {
  const keys = ['PATH', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'WINDIR', 'LANG', 'LC_ALL', 'TERM', 'NO_COLOR'];
  const env: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  env.HOME = codexHome;
  env.CODEX_HOME = codexHome;
  // Keep the executable's directory available without inheriting API/production credentials.
  if (!env.PATH) env.PATH = dirname(executable);
  return env;
}

function redact(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/((?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}

function isWithin(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}
