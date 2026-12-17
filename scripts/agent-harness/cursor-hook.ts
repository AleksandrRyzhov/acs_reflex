import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decideCursorHook, loadLease, type ActiveLease } from './cursor-policy';

const raw = await new Response(Bun.stdin.stream()).text();
let payload: Record<string, unknown> = {};
try {
  const parsed = JSON.parse(raw) as unknown;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
} catch {
  process.stdout.write(JSON.stringify({ permission: 'deny', agent_message: 'hook payload is not JSON' }));
  process.exit(0);
}

const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
let lease: ActiveLease | null | 'invalid' = null;
try {
  const body = await readFile(resolve(cwd, '.agent-harness', 'active-lease.json'), 'utf8');
  lease = loadLease(body);
} catch {
  lease = null;
}

process.stdout.write(JSON.stringify(decideCursorHook(payload, lease, cwd)));
