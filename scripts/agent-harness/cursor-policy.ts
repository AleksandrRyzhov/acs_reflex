import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isSensitiveRepositoryPath, isWriteRole } from './file-policy';
import { ROLE_SET, type StageRole } from './task-store';

export interface ActiveLease {
  readonly version: 1;
  readonly taskId: string;
  readonly role: StageRole;
  readonly branch: string;
  readonly scope: readonly string[];
  readonly expiresAt: string;
}

export type LeaseState = ActiveLease | null | 'invalid' | 'expired';
export type HookSession = 'active' | 'inactive' | 'invalid';

export interface HookDecision {
  readonly permission: 'allow' | 'deny';
  readonly agent_message?: string;
  readonly user_message?: string;
}

const PROTECTED_WRITE = new Set([
  '.cursor/hooks.json',
  'scripts/agent-harness/cursor-hook.ts',
  'scripts/agent-harness/cursor-hook.cmd',
  'scripts/agent-harness/cursor-policy.ts',
  'scripts/agent-harness/file-policy.ts',
  'scripts/agent-harness/model-config.ts',
  '.agent-harness/active-lease.json',
  '.agent-harness/session.json',
  '.agent-harness/stage-prompt.md',
]);

export function loadLease(raw: string, now = new Date()): LeaseState {
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveLease>;
    if (parsed.version !== 1 || typeof parsed.taskId !== 'string' || typeof parsed.role !== 'string' || !ROLE_SET[parsed.role as StageRole]) {
      return 'invalid';
    }
    if (typeof parsed.expiresAt !== 'string' || Number.isNaN(Date.parse(parsed.expiresAt))) return 'invalid';
    if (Date.parse(parsed.expiresAt) <= now.getTime()) return 'expired';
    if (!Array.isArray(parsed.scope) || parsed.scope.some((entry) => typeof entry !== 'string')) return 'invalid';
    return {
      version: 1,
      taskId: parsed.taskId,
      role: parsed.role as StageRole,
      branch: typeof parsed.branch === 'string' ? parsed.branch : '',
      scope: parsed.scope,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return 'invalid';
  }
}

export function loadSession(raw: string): Exclude<HookSession, 'inactive'> {
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; taskId?: unknown };
    if (parsed.version === 1 && typeof parsed.taskId === 'string' && parsed.taskId.length > 0) return 'active';
  } catch {
    return 'invalid';
  }
  return 'invalid';
}

export function decideCursorHook(
  payload: Record<string, unknown>,
  lease: LeaseState,
  cwd: string,
  session: HookSession = 'inactive',
): HookDecision {
  const command = shellCommand(payload);
  if (command != null) {
    const forbidden = forbiddenCommand(command);
    if (forbidden) return deny(forbidden);
    if (session !== 'inactive' || lease === 'invalid' || lease === 'expired' || isLease(lease)) {
      return deny('shell is denied while a harness stage is active or its lease cannot be verified');
    }
    return { permission: 'allow' };
  }

  if (typeof payload.subagent_id === 'string' && session === 'inactive') return { permission: 'allow' };

  const readPath = readPathOf(payload);
  if (readPath) {
    const relativePath = toRelative(cwd, readPath);
    if (relativePath && isSensitiveRepositoryPath(relativePath)) return deny('sensitive files are not readable by agents');
  }

  const writePath = writePathOf(payload);
  if (writePath) {
    const relativePath = toRelative(cwd, writePath);
    if (!relativePath) return deny('path escapes the workspace');
    if (isSensitiveRepositoryPath(relativePath) || PROTECTED_WRITE.has(relativePath)) {
      return deny('protected or sensitive path cannot be changed by an agent');
    }
    if (session !== 'inactive' && !isLease(lease)) return deny('harness lease cannot be verified');
    if (lease === 'invalid' || lease === 'expired') return deny('harness lease cannot be verified');
    if (isLease(lease)) {
      if (!isWriteRole(lease.role)) return deny('role is read-only');
      const allowed = lease.scope.some((entry) => entry.replaceAll('\\', '/') === relativePath);
      if (!allowed) return deny('write is outside the worker file scope');
    }
  }
  return { permission: 'allow' };
}

function isLease(lease: LeaseState): lease is ActiveLease {
  return typeof lease === 'object' && lease !== null;
}

function deny(message: string): HookDecision {
  return { permission: 'deny', agent_message: message, user_message: message };
}

function shellCommand(payload: Record<string, unknown>): string | null {
  if (typeof payload.command === 'string' && payload.tool_name == null && payload.file_path == null) return payload.command;
  const tool = toolName(payload);
  if (tool === 'shell') {
    const input = objectInput(payload.tool_input ?? payload.input ?? payload.arguments);
    if (typeof input?.command === 'string') return input.command;
  }
  return null;
}

function readPathOf(payload: Record<string, unknown>): string | null {
  if (typeof payload.file_path === 'string' && payload.tool_name == null) return payload.file_path;
  if (toolName(payload) === 'read') {
    const input = objectInput(payload.tool_input ?? payload.input ?? payload.arguments);
    const path = input?.path ?? input?.file_path ?? input?.target_file;
    return typeof path === 'string' ? path : null;
  }
  return null;
}

function writePathOf(payload: Record<string, unknown>): string | null {
  const tool = toolName(payload);
  if (tool !== 'write' && tool !== 'delete' && tool !== 'edit') return null;
  const input = objectInput(payload.tool_input ?? payload.input ?? payload.arguments);
  const path = input?.path ?? input?.file_path ?? input?.target_file;
  return typeof path === 'string' ? path : null;
}

function toolName(payload: Record<string, unknown>): string {
  return typeof payload.tool_name === 'string' ? payload.tool_name.toLowerCase() : '';
}

function objectInput(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function forbiddenCommand(command: string): string | null {
  const normalized = command.replaceAll('\0', '');
  if (/\bgit\s+merge\b/i.test(normalized)) return 'git merge is not allowed';
  if (/\bgh\s+pr\s+merge\b/i.test(normalized)) return 'pull request merge is not allowed';
  if (/\bgit\s+push\b/i.test(normalized) && /(\s-[^\s]*f\b|\s--force\b|\smain\b|\smaster\b)/i.test(normalized)) {
    return 'push to main and force-push are not allowed';
  }
  if (/\bprisma\b[\s\S]{0,80}\bmigrate\s+deploy\b/i.test(normalized)) return 'production migrate deploy is not allowed';
  if (/(^|\s)(?:type|cat|Get-Content)\s+[^\n]*\.env\b/i.test(normalized)) return 'reading env files is not allowed';
  return null;
}

function toRelative(cwd: string, candidate: string): string | null {
  const absolute = isAbsolute(candidate) ? candidate : resolve(cwd, candidate);
  const rel = relative(cwd, absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  const normalized = rel.split(sep).join('/');
  return normalized;
}
