import type { Database } from 'bun:sqlite';
import { isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const STAGES = [
  'discovery',
  'specification',
  'planning',
  'test_design',
  'implementation',
  'integration',
  'review',
  'qa',
  'acceptance',
] as const;

export type StageKey = (typeof STAGES)[number];
export type TaskStatus = 'queued' | 'running' | 'blocked' | 'failed' | 'accepted' | 'cancelled';
export type StageStatus = 'pending' | 'running' | 'passed' | 'failed';
export type StageRole =
  | 'explorer'
  | 'architect'
  | 'planner'
  | 'test_engineer'
  | 'implementation'
  | 'integration'
  | 'reviewer'
  | 'qa_verifier'
  | 'acceptance';

export interface TaskInput {
  readonly request: string;
  readonly branch: string;
  readonly worktreePath?: string | null;
  readonly maxRepairAttempts?: number;
}

export interface TaskRecord {
  readonly id: string;
  readonly request: string;
  readonly branch: string;
  readonly worktreePath: string | null;
  readonly status: TaskStatus;
  readonly currentStage: StageKey | null;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: string | null;
  readonly repairAttempts: number;
  readonly maxRepairAttempts: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StageRecord {
  readonly id: string;
  readonly taskId: string;
  readonly key: StageKey;
  readonly role: StageRole;
  readonly ordinal: number;
  readonly status: StageStatus;
  readonly attempts: number;
  readonly exitCode: number | null;
  readonly errorSignature: string | null;
  readonly sameErrorCount: number;
}

export interface ClaimedStage {
  readonly task: TaskRecord;
  readonly stage: StageRecord;
  readonly workerId: string;
  readonly leaseExpiresAt: string;
}

export interface TaskArtifact {
  readonly id: string;
  readonly taskId: string;
  readonly stageId: string;
  readonly kind: string;
  readonly relativePath: string;
  readonly sha256: string;
  readonly createdAt: string;
}

export interface TaskEvent {
  readonly id: number;
  readonly taskId: string;
  readonly stageId: string | null;
  readonly type: string;
  readonly actor: string;
  readonly fromStatus: string | null;
  readonly toStatus: string | null;
  readonly errorCode: string | null;
  readonly createdAt: string;
}

const ROLES: readonly StageRole[] = [
  'explorer',
  'architect',
  'planner',
  'test_engineer',
  'implementation',
  'integration',
  'reviewer',
  'qa_verifier',
  'acceptance',
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS harness_tasks (
  id TEXT PRIMARY KEY,
  request TEXT NOT NULL CHECK(length(trim(request)) > 0),
  branch TEXT NOT NULL CHECK(length(trim(branch)) > 0),
  worktree_path TEXT,
  status TEXT NOT NULL CHECK(status IN ('queued','running','blocked','failed','accepted','cancelled')),
  current_stage TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  repair_attempts INTEGER NOT NULL DEFAULT 0 CHECK(repair_attempts >= 0),
  max_repair_attempts INTEGER NOT NULL DEFAULT 3 CHECK(max_repair_attempts BETWEEN 0 AND 10),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS harness_stages (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES harness_tasks(id) ON DELETE CASCADE,
  stage_key TEXT NOT NULL,
  role TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  status TEXT NOT NULL CHECK(status IN ('pending','running','passed','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  started_at TEXT,
  finished_at TEXT,
  exit_code INTEGER,
  error_signature TEXT,
  same_error_count INTEGER NOT NULL DEFAULT 0 CHECK(same_error_count >= 0),
  UNIQUE(task_id, stage_key),
  UNIQUE(task_id, ordinal)
);
CREATE TABLE IF NOT EXISTS harness_stage_dependencies (
  stage_id TEXT NOT NULL REFERENCES harness_stages(id) ON DELETE CASCADE,
  depends_on_stage_id TEXT NOT NULL REFERENCES harness_stages(id) ON DELETE CASCADE,
  PRIMARY KEY(stage_id, depends_on_stage_id),
  CHECK(stage_id <> depends_on_stage_id)
);
CREATE TABLE IF NOT EXISTS harness_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES harness_tasks(id) ON DELETE CASCADE,
  stage_id TEXT REFERENCES harness_stages(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS harness_tasks_claim_idx ON harness_tasks(status, lease_expires_at);
CREATE INDEX IF NOT EXISTS harness_stages_ready_idx ON harness_stages(task_id, status, ordinal);
CREATE INDEX IF NOT EXISTS harness_events_task_idx ON harness_events(task_id, id);
CREATE TABLE IF NOT EXISTS harness_artifacts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES harness_tasks(id) ON DELETE CASCADE,
  stage_id TEXT NOT NULL REFERENCES harness_stages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS harness_artifacts_task_idx ON harness_artifacts(task_id, id);
CREATE TRIGGER IF NOT EXISTS harness_events_no_update
BEFORE UPDATE ON harness_events BEGIN SELECT RAISE(ABORT, 'harness events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS harness_events_no_delete
BEFORE DELETE ON harness_events BEGIN SELECT RAISE(ABORT, 'harness events are append-only'); END;
`;

interface TaskRow {
  id: string; request: string; branch: string; worktree_path: string | null; status: TaskStatus;
  current_stage: StageKey | null; lease_owner: string | null; lease_expires_at: string | null; repair_attempts: number; max_repair_attempts: number; created_at: string; updated_at: string;
}
interface EventRow { id: number; task_id: string; stage_id: string | null; type: string; actor: string; from_status: string | null; to_status: string | null; error_code: string | null; created_at: string; }
interface StageRow {
  id: string; task_id: string; stage_key: StageKey; role: StageRole; ordinal: number; status: StageStatus;
  attempts: number; exit_code: number | null; error_signature: string | null; same_error_count: number;
}

export class TaskStore {
  constructor(private readonly db: Database) {
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    const version = (this.db.query('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (version > 2) throw new Error('Agent Harness database schema is newer than this runtime');
    if (version === 0) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(SCHEMA);
        this.db.exec('PRAGMA user_version = 2');
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    } else if (version === 1) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`CREATE TABLE IF NOT EXISTS harness_artifacts (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL REFERENCES harness_tasks(id) ON DELETE CASCADE,
          stage_id TEXT NOT NULL REFERENCES harness_stages(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          relative_path TEXT NOT NULL,
          sha256 TEXT NOT NULL CHECK(length(sha256) = 64),
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS harness_artifacts_task_idx ON harness_artifacts(task_id, id);`);
        this.db.exec('PRAGMA user_version = 2');
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  create(input: TaskInput, actor = 'operator', now = new Date()): TaskRecord {
    const request = input.request.trim();
    const branch = input.branch.trim();
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(actor)) throw new Error('actor must be a safe identifier');
    const maxRepairAttempts = input.maxRepairAttempts ?? 3;
    if (!request || request.length > 12_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(request)) {
      throw new Error('task request must be non-empty, at most 12000 characters, and contain no control characters');
    }
    if (!/^(feat|fix|chore|refactor|docs|test|agent)\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) || branch.includes('..') || branch.includes('//')) {
      throw new Error('task branch must be a namespaced non-main feature branch');
    }
    if (!Number.isInteger(maxRepairAttempts) || maxRepairAttempts < 0 || maxRepairAttempts > 10) {
      throw new Error('maxRepairAttempts must be an integer from 0 to 10');
    }
    const id = randomUUID();
    const timestamp = now.toISOString();
    this.transaction(() => {
      this.db.query(`INSERT INTO harness_tasks
        (id, request, branch, worktree_path, status, created_at, updated_at, max_repair_attempts)
        VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`).run(id, request, branch, input.worktreePath ?? null, timestamp, timestamp, maxRepairAttempts);
      const stageIds = new Map<StageKey, string>();
      STAGES.forEach((key, ordinal) => {
        const stageId = randomUUID();
        stageIds.set(key, stageId);
        this.db.query(`INSERT INTO harness_stages (id, task_id, stage_key, role, ordinal, status)
          VALUES (?, ?, ?, ?, ?, 'pending')`).run(stageId, id, key, ROLES[ordinal]!, ordinal);
        if (ordinal > 0) {
          this.db.query('INSERT INTO harness_stage_dependencies (stage_id, depends_on_stage_id) VALUES (?, ?)')
            .run(stageId, stageIds.get(STAGES[ordinal - 1]!)!);
        }
      });
      this.event(id, null, 'task.created', actor, null, 'queued', null, timestamp);
    });
    return this.get(id)!;
  }

  attachWorktree(taskId: string, worktreePath: string, actor = 'orchestrator', now = new Date()): void {
    if (!isAbsolute(worktreePath) || worktreePath.includes(String.fromCharCode(0))) throw new Error('worktreePath must be an absolute safe path');
    this.transaction(() => {
      const task = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
      if (!task || task.status !== 'queued' || task.worktree_path) throw new Error('task cannot accept a worktree');
      this.db.query('UPDATE harness_tasks SET worktree_path = ?, updated_at = ? WHERE id = ?')
        .run(worktreePath, now.toISOString(), taskId);
      this.event(taskId, null, 'task.worktreeAttached', actor, null, worktreePath, null, now.toISOString());
    });
  }

  get(taskId: string): TaskRecord | null {
    const row = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
    return row ? taskOf(row) : null;
  }

  stages(taskId: string): StageRecord[] {
    const rows = this.db.query('SELECT * FROM harness_stages WHERE task_id = ? ORDER BY ordinal').all(taskId) as StageRow[];
    return rows.map(stageOf);
  }

  artifacts(taskId: string): TaskArtifact[] {
    const rows = this.db.query('SELECT * FROM harness_artifacts WHERE task_id = ? ORDER BY created_at, id')
      .all(taskId) as Array<{ id: string; task_id: string; stage_id: string; kind: string; relative_path: string; sha256: string; created_at: string }>;
    return rows.map((row) => ({
      id: row.id, taskId: row.task_id, stageId: row.stage_id, kind: row.kind,
      relativePath: row.relative_path, sha256: row.sha256, createdAt: row.created_at,
    }));
  }

  recordArtifact(
    taskId: string, stageId: string, kind: string, relativePath: string, sha256: string,
    actor = 'orchestrator', now = new Date(),
  ): TaskArtifact {
    if (!/^[a-z][a-z0-9._-]{0,63}$/.test(kind)) throw new Error('artifact kind must be a safe identifier');
    if (!relativePath || relativePath.length > 512 || relativePath.startsWith('/') || relativePath.startsWith('\\\\') ||
        relativePath.split(/[\\/]/).some((part) => part === '' || part === '..' || part === '.')) {
      throw new Error('artifact path must be a safe relative path');
    }
    if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new Error('artifact sha256 must be 64 hexadecimal characters');
    const id = randomUUID();
    const createdAt = now.toISOString();
    this.transaction(() => {
      const stage = this.db.query('SELECT 1 AS yes FROM harness_stages WHERE id = ? AND task_id = ?')
        .get(stageId, taskId) as { yes: number } | null;
      if (!stage) throw new Error('artifact stage does not belong to task');
      this.db.query(`INSERT INTO harness_artifacts (id, task_id, stage_id, kind, relative_path, sha256, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, taskId, stageId, kind, relativePath, sha256, createdAt);
      this.event(taskId, stageId, 'artifact.recorded', actor, null, kind, null, createdAt);
    });
    return this.artifacts(taskId).find((artifact) => artifact.id === id)!;
  }

  events(taskId: string): TaskEvent[] {
    const rows = this.db.query('SELECT * FROM harness_events WHERE task_id = ? ORDER BY id').all(taskId) as EventRow[];
    return rows.map((row) => ({
      id: row.id, taskId: row.task_id, stageId: row.stage_id, type: row.type, actor: row.actor,
      fromStatus: row.from_status, toStatus: row.to_status, errorCode: row.error_code, createdAt: row.created_at,
    }));
  }

  claimNext(taskId: string, workerId: string, leaseMs = 60_000, now = new Date()): ClaimedStage | null {
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(workerId) || !Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 15 * 60_000) {
      throw new Error('workerId and leaseMs (1000..900000) are required');
    }
    let claimed: ClaimedStage | null = null;
    this.transaction(() => {
      const task = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
      if (!task || ['accepted', 'failed', 'cancelled'].includes(task.status)) return;
      const nowIso = now.toISOString();
      if (task.lease_owner && task.lease_expires_at && task.lease_expires_at > nowIso) return;

      if (task.lease_owner && task.lease_expires_at && task.lease_expires_at <= nowIso) {
        const active = this.db.query("SELECT * FROM harness_stages WHERE task_id = ? AND status = 'running'")
          .get(taskId) as StageRow | null;
        if (active) {
          this.db.query("UPDATE harness_stages SET status = 'pending', started_at = NULL WHERE id = ?").run(active.id);
          this.event(taskId, active.id, 'stage.leaseExpired', 'system', 'running', 'pending', null, nowIso);
        }
        this.event(taskId, active?.id ?? null, 'task.leaseExpired', 'system', task.status, 'queued', null, nowIso);
      }

      const row = this.db.query(`
        SELECT s.* FROM harness_stages s
        WHERE s.task_id = ? AND s.status = 'pending'
          AND NOT EXISTS (
            SELECT 1 FROM harness_stage_dependencies d
            JOIN harness_stages dep ON dep.id = d.depends_on_stage_id
            WHERE d.stage_id = s.id AND dep.status <> 'passed'
          )
        ORDER BY s.ordinal LIMIT 1
      `).get(taskId) as StageRow | null;
      if (!row) {
        const failed = this.db.query("SELECT 1 AS yes FROM harness_stages WHERE task_id = ? AND status = 'failed' LIMIT 1")
          .get(taskId) as { yes: number } | null;
        const pending = this.db.query("SELECT 1 AS yes FROM harness_stages WHERE task_id = ? AND status = 'pending' LIMIT 1")
          .get(taskId) as { yes: number } | null;
        if (failed && task.status !== 'blocked') {
          this.db.query("UPDATE harness_tasks SET status = 'blocked', lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?")
            .run(nowIso, taskId);
        } else if (!pending && !failed) {
          this.db.query("UPDATE harness_tasks SET status = 'accepted', current_stage = 'acceptance', lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?")
            .run(nowIso, taskId);
          this.event(taskId, null, 'task.accepted', 'system', task.status, 'accepted', null, nowIso);
        }
        return;
      }

      const leaseExpiresAt = new Date(now.getTime() + leaseMs).toISOString();
      this.db.query("UPDATE harness_stages SET status = 'running', attempts = attempts + 1, started_at = ? WHERE id = ?")
        .run(nowIso, row.id);
      this.db.query("UPDATE harness_tasks SET status = 'running', current_stage = ?, lease_owner = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?")
        .run(row.stage_key, workerId, leaseExpiresAt, nowIso, taskId);
      this.event(taskId, row.id, 'stage.claimed', workerId, 'pending', 'running', null, nowIso);
      claimed = {
        task: this.get(taskId)!,
        stage: stageOf({ ...row, status: 'running', attempts: row.attempts + 1 }),
        workerId,
        leaseExpiresAt,
      };
    });
    return claimed;
  }

  heartbeat(taskId: string, workerId: string, leaseMs = 60_000, now = new Date()): string {
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(workerId) || !Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 15 * 60_000) {
      throw new Error('workerId and leaseMs (1000..900000) are required');
    }
    const leaseExpiresAt = new Date(now.getTime() + leaseMs).toISOString();
    const result = this.db.query(`UPDATE harness_tasks SET lease_expires_at = ?, updated_at = ?
      WHERE id = ? AND status = 'running' AND lease_owner = ? AND lease_expires_at > ?`)
      .run(leaseExpiresAt, now.toISOString(), taskId, workerId, now.toISOString());
    if (result.changes !== 1) throw new Error('task lease is not owned by this worker');
    return leaseExpiresAt;
  }

  completeStage(
    taskId: string,
    stageId: string,
    workerId: string,
    result: { readonly exitCode: number; readonly errorCode?: string | null },
    now = new Date(),
  ): void {
    if (!Number.isInteger(result.exitCode)) throw new Error('exitCode must be an integer');
    if (result.exitCode !== 0 && !result.errorCode) throw new Error('failed stages require a short machine errorCode');
    if (result.errorCode != null && !/^[A-Z0-9_.:-]{1,64}$/.test(result.errorCode)) {
      throw new Error('errorCode must be a short non-sensitive code, not an error message');
    }
    this.transaction(() => {
      const task = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
      const stage = this.db.query('SELECT * FROM harness_stages WHERE id = ? AND task_id = ?').get(stageId, taskId) as StageRow | null;
      if (!task || !stage || task.status !== 'running' || task.lease_owner !== workerId || !task.lease_expires_at || task.lease_expires_at <= now.toISOString() || stage.status !== 'running') {
        throw new Error('stage lease is not owned by this worker');
      }
      const passed = result.exitCode === 0;
      const signature = result.errorCode ? createHash('sha256').update(result.errorCode).digest('hex') : null;
      const sameCount = passed ? stage.same_error_count : stage.error_signature === signature ? stage.same_error_count + 1 : 1;
      const status: StageStatus = passed ? 'passed' : 'failed';
      this.db.query(`UPDATE harness_stages SET status = ?, finished_at = ?, exit_code = ?, error_signature = ?, same_error_count = ?
        WHERE id = ?`).run(status, now.toISOString(), result.exitCode, signature, sameCount, stageId);
      const terminalFailure = !passed && (sameCount >= 2 || task.repair_attempts >= task.max_repair_attempts);
      const nextTaskStatus: TaskStatus = passed ? 'queued' : terminalFailure ? 'failed' : 'blocked';
      this.db.query('UPDATE harness_tasks SET status = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?')
        .run(nextTaskStatus, now.toISOString(), taskId);
      this.event(taskId, stageId, passed ? 'stage.passed' : 'stage.failed', workerId, 'running', status, result.errorCode ?? null, now.toISOString());
      if (terminalFailure) this.event(taskId, stageId, 'task.failed', 'system', 'blocked', 'failed', result.errorCode ?? null, now.toISOString());
    });
  }

  startRepair(taskId: string, actor: string, restartFrom?: StageKey, now = new Date()): void {
    this.transaction(() => {
      const task = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
      if (!task || task.status !== 'blocked' || task.lease_owner) throw new Error('task is not available for repair');
      if (task.repair_attempts >= task.max_repair_attempts) throw new Error('repair attempt limit reached');
      const failed = this.db.query("SELECT * FROM harness_stages WHERE task_id = ? AND status = 'failed' ORDER BY ordinal DESC LIMIT 1")
        .get(taskId) as StageRow | null;
      if (!failed || failed.same_error_count >= 2) throw new Error('repeated failure requires root-cause escalation');
      const restartOrdinal = restartFrom ? STAGES.indexOf(restartFrom) : failed.ordinal;
      if (restartOrdinal < 0 || restartOrdinal > failed.ordinal) throw new Error('repair restart stage must not follow the failed stage');
      const restartStage = this.db.query('SELECT * FROM harness_stages WHERE task_id = ? AND ordinal = ?')
        .get(taskId, restartOrdinal) as StageRow | null;
      if (!restartStage) throw new Error('repair restart stage not found');
      this.db.query(`UPDATE harness_stages SET status = 'pending', started_at = NULL, finished_at = NULL, exit_code = NULL
        WHERE task_id = ? AND ordinal >= ?`).run(taskId, restartOrdinal);
      this.db.query("UPDATE harness_tasks SET status = 'queued', current_stage = ?, repair_attempts = repair_attempts + 1, updated_at = ? WHERE id = ?")
        .run(restartStage.stage_key, now.toISOString(), taskId);
      this.event(taskId, restartStage.id, 'task.repairStarted', actor, 'blocked', 'queued', null, now.toISOString());
    });
  }

  cancel(taskId: string, actor: string, now = new Date()): void {
    this.transaction(() => {
      const task = this.db.query('SELECT * FROM harness_tasks WHERE id = ?').get(taskId) as TaskRow | null;
      if (!task || ['accepted', 'failed', 'cancelled'].includes(task.status)) throw new Error('task cannot be cancelled');
      this.db.query("UPDATE harness_tasks SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?")
        .run(now.toISOString(), taskId);
      this.db.query("UPDATE harness_stages SET status = 'pending' WHERE task_id = ? AND status = 'running'").run(taskId);
      this.event(taskId, null, 'task.cancelled', actor, task.status, 'cancelled', null, now.toISOString());
    });
  }

  private event(
    taskId: string, stageId: string | null, type: string, actor: string,
    fromStatus: string | null, toStatus: string | null, errorCode: string | null, createdAt: string,
  ): void {
    if (!/^[A-Za-z0-9._:-]{1,80}$/.test(actor)) throw new Error('event actor must be a safe identifier');
    this.db.query(`INSERT INTO harness_events (task_id, stage_id, type, actor, from_status, to_status, error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(taskId, stageId, type, actor, fromStatus, toStatus, errorCode, createdAt);
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function taskOf(row: TaskRow): TaskRecord {
  return {
    id: row.id, request: row.request, branch: row.branch, worktreePath: row.worktree_path,
    status: row.status, currentStage: row.current_stage, leaseOwner: row.lease_owner, leaseExpiresAt: row.lease_expires_at,
    repairAttempts: row.repair_attempts,
    maxRepairAttempts: row.max_repair_attempts, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function stageOf(row: StageRow): StageRecord {
  return {
    id: row.id, taskId: row.task_id, key: row.stage_key, role: row.role, ordinal: row.ordinal,
    status: row.status, attempts: row.attempts, exitCode: row.exit_code,
    errorSignature: row.error_signature, sameErrorCount: row.same_error_count,
  };
}
