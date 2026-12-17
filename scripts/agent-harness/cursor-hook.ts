import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decideCursorHook, loadLease, loadSession, type HookSession, type LeaseState } from './cursor-policy';

const raw = await new Response(Bun.stdin.stream()).text();
let payload: Record<string, unknown> = {};
try {
  const parsed = JSON.parse(raw) as unknown;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
} catch {
  process.stdout.write(JSON.stringify({ permission: 'deny', agent_message: 'hook payload is not JSON' }));
  process.exit(2);
}

const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
let session: HookSession = 'inactive';
try {
  session = loadSession(await readFile(resolve(cwd, '.agent-harness', 'session.json'), 'utf8'));
} catch {
  session = 'inactive';
}
let lease: LeaseState = null;
try {
  lease = loadLease(await readFile(resolve(cwd, '.agent-harness', 'active-lease.json'), 'utf8'));
} catch (error) {
  const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
  lease = missing ? null : 'invalid';
}

const decision = decideCursorHook(payload, lease, cwd, session);
process.stdout.write(JSON.stringify(decision));
if (decision.permission === 'deny') process.exitCode = 2;
