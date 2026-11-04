/**
 * Хранилище моста: bun:sqlite, WAL, версия схемы в PRAGMA user_version (ADR-0047, п. 1).
 * Колонки только скалярные — JSON в этой базе запрещён так же, как в продукте.
 */
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 4;

const SCHEMA = `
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

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  session_key TEXT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  input_tokens INTEGER,
  cache_tokens INTEGER,
  output_tokens INTEGER,
  transcript_path TEXT,
  source TEXT NOT NULL CHECK (source IN ('hook', 'manual')),
  model TEXT
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  sent_parts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  fail_reason TEXT,
  session_id INTEGER REFERENCES sessions (id)
);
CREATE INDEX outbox_pending ON outbox (id) WHERE status = 'pending';

CREATE TABLE pending_inputs (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  task_id INTEGER,
  session_id INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  consumed_at TEXT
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

export interface OutboxRow {
  id: number;
  chatId: string;
  body: string;
  status: string;
  sentParts: number;
  createdAt: string;
  /** Итог сессии. null — служебное сообщение, кнопки «Продолжить» нет. */
  sessionId: number | null;
}

export interface SessionDraft {
  source: 'hook' | 'manual';
  sessionKey: string | null;
  transcriptPath: string | null;
  title: string;
  createdAt?: string;
  inputTokens?: number | null;
  cacheTokens?: number | null;
  outputTokens?: number | null;
  model?: string | null;
}

export interface SessionView {
  id: number;
  source: string;
  title: string;
  sessionKey: string | null;
  createdAt: string;
  inputTokens: number | null;
  cacheTokens: number | null;
  outputTokens: number | null;
  model: string | null;
}

export interface TaskView {
  id: number;
  kind: string;
  status: string;
  title: string;
  body: string;
  sessionKey: string | null;
  startedAt: string | null;
}

export interface TaskDetail {
  id: number;
  kind: string;
  status: string;
  title: string;
  body: string;
  workspace: string | null;
  sessionKey: string | null;
  pid: number | null;
  model: string | null;
  startedAt: string | null;
  gateRounds: number;
  treeHash: string | null;
}

/** Сессия вместе с путём журнала: по времени файла видно, открыта ли она в редакторе. */
export interface SessionFile {
  id: number;
  sessionKey: string | null;
  title: string;
  transcriptPath: string | null;
}

export interface PendingDraft {
  chatId: string;
  token: string;
  action: string;
  taskId: number | null;
  sessionId: number | null;
  expiresAt: string | null;
}

export interface PendingRow {
  id: number;
  chatId: string;
  token: string;
  action: string;
  taskId: number | null;
  sessionId: number | null;
  expiresAt: string | null;
  consumedAt: string | null;
}

export interface SessionRow {
  source: string;
  title: string;
  sessionKey: string | null;
}

export interface TaskBrief {
  id: number;
  title: string;
  status: string;
}

export interface StartupTasks {
  interrupted: TaskBrief[];
  queued: TaskBrief[];
  running: TaskBrief[];
}

interface OutboxSql {
  id: number;
  chat_id: string;
  body: string;
  status: string;
  sent_parts: number;
  created_at: string;
  session_id: number | null;
}

interface SessionSql {
  source: string;
  title: string;
  session_key: string | null;
}

interface SessionViewSql {
  id: number;
  source: string;
  title: string;
  session_key: string | null;
  created_at: string;
  input_tokens: number | null;
  cache_tokens: number | null;
  output_tokens: number | null;
  model: string | null;
}

interface TaskViewSql {
  id: number;
  kind: string;
  status: string;
  title: string;
  body: string;
  session_key: string | null;
  started_at: string | null;
}

interface TaskSql {
  id: number;
  kind: string;
  status: string;
  title: string;
  body: string;
  workspace: string | null;
  session_key: string | null;
  pid: number | null;
  model: string | null;
  started_at: string | null;
  gate_rounds: number;
  tree_hash: string | null;
}

interface SessionFileSql {
  id: number;
  session_key: string | null;
  title: string;
  transcript_path: string | null;
}

const TASK_COLUMNS = `id, kind, status, title, body, workspace, session_key, pid, model, started_at, gate_rounds, tree_hash`;

interface PendingSql {
  id: number;
  chat_id: string;
  token: string;
  action: string;
  task_id: number | null;
  session_id: number | null;
  expires_at: string | null;
  consumed_at: string | null;
}

interface AuditSql {
  kind: string;
  detail: string;
}

interface VersionSql {
  user_version: number;
}

interface JournalSql {
  journal_mode: string;
}

export function repoRoot(): string {
  return fileURLToPath(new URL('../..', import.meta.url));
}

export function statePath(): string {
  return process.env.DEV_TG_STATE_PATH || join(repoRoot(), '.cache', 'dev-tg', 'state.db');
}

export function envFilePath(): string {
  return process.env.DEV_TG_ENV_FILE || join(repoRoot(), '.env');
}

function nowIso(): string {
  return new Date().toISOString();
}

export class DevTgStore {
  private closed = false;

  constructor(private readonly db: Database) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  schemaVersion(): number {
    return this.db.query<VersionSql, []>('PRAGMA user_version').get()?.user_version ?? 0;
  }

  journalMode(): string {
    return this.db.query<JournalSql, []>('PRAGMA journal_mode').get()?.journal_mode ?? '';
  }

  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  insertOutbox(chatId: string, body: string, sessionId: number | null = null): number {
    const result = this.db
      .query(
        `INSERT INTO outbox (chat_id, body, status, sent_parts, created_at, session_id)
         VALUES (?, ?, 'pending', 0, ?, ?)`,
      )
      .run(chatId, body, nowIso(), sessionId);
    return Number(result.lastInsertRowid);
  }

  insertSession(session: SessionDraft): number {
    const result = this.db
      .query(
        `INSERT INTO sessions (session_key, title, created_at, input_tokens, cache_tokens, output_tokens, transcript_path, source, model)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.sessionKey,
        session.title,
        session.createdAt ?? nowIso(),
        session.inputTokens ?? null,
        session.cacheTokens ?? null,
        session.outputTokens ?? null,
        session.transcriptPath,
        session.source,
        session.model ?? null,
      );
    return Number(result.lastInsertRowid);
  }

  nextPending(): OutboxRow | null {
    const row = this.db
      .query<OutboxSql, []>(
        `SELECT id, chat_id, body, status, sent_parts, created_at, session_id
         FROM outbox WHERE status = 'pending' ORDER BY id LIMIT 1`,
      )
      .get();
    if (!row) return null;
    return {
      id: row.id,
      chatId: row.chat_id,
      body: row.body,
      status: row.status,
      sentParts: row.sent_parts,
      createdAt: row.created_at,
      sessionId: row.session_id,
    };
  }

  setSentParts(id: number, parts: number): void {
    this.db.query('UPDATE outbox SET sent_parts = ? WHERE id = ?').run(parts, id);
  }

  markSent(id: number): void {
    this.db.query(`UPDATE outbox SET status = 'sent', sent_at = ? WHERE id = ?`).run(nowIso(), id);
  }

  /** Сообщение Telegram больше не повторяем: статус и короткая причина, без текста. */
  markFailed(id: number, reason: string): void {
    this.db.query(`UPDATE outbox SET status = 'failed', fail_reason = ? WHERE id = ?`).run(reason, id);
  }

  /** Причина без текста сообщения: в тексте могли остаться секреты. */
  audit(kind: string, detail: string): void {
    this.db.query('INSERT INTO audit (at, kind, detail) VALUES (?, ?, ?)').run(nowIso(), kind, detail);
  }

  startupTasks(): StartupTasks {
    const rows = this.db
      .query<TaskBrief, []>(
        `SELECT id, title, status FROM tasks
         WHERE status IN ('interrupted', 'queued', 'running') ORDER BY id`,
      )
      .all();
    return {
      interrupted: rows.filter((row) => row.status === 'interrupted'),
      queued: rows.filter((row) => row.status === 'queued'),
      running: rows.filter((row) => row.status === 'running'),
    };
  }

  outboxBodies(): string[] {
    return this.db
      .query<{ body: string }, []>('SELECT body FROM outbox ORDER BY id')
      .all()
      .map((row) => row.body);
  }

  outboxStatus(body: string): string | null {
    return this.db.query<{ status: string }, [string]>('SELECT status FROM outbox WHERE body = ?').get(body)?.status ?? null;
  }

  /** Связь исходящего с сессией. null — служебное или строки нет. */
  outboxSessionId(body: string): number | null {
    return (
      this.db
        .query<{ session_id: number | null }, [string]>('SELECT session_id FROM outbox WHERE body = ?')
        .get(body)?.session_id ?? null
    );
  }

  outboxMeta(body: string): { status: string; failReason: string | null } | null {
    const row = this.db
      .query<{ status: string; fail_reason: string | null }, [string]>('SELECT status, fail_reason FROM outbox WHERE body = ?')
      .get(body);
    if (!row) return null;
    return { status: row.status, failReason: row.fail_reason };
  }

  getKv(key: string): string | null {
    return this.db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?').get(key)?.value ?? null;
  }

  setKv(key: string, value: string): void {
    this.db
      .query('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  /** Следующий `update_id`, который ещё не подтверждён. 0 — опрос ещё не вёл смещение. */
  offset(): number {
    const raw = this.getKv('tg_offset');
    if (raw === null) return 0;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  setOffset(value: number): void {
    this.setKv('tg_offset', String(value));
  }

  foreignCount(): number {
    const raw = this.getKv('foreign_count');
    const value = raw === null ? 0 : Number(raw);
    return Number.isFinite(value) ? value : 0;
  }

  bumpForeign(): void {
    this.setKv('foreign_count', String(this.foreignCount() + 1));
  }

  insertQueuedTask(task: {
    kind: string;
    title: string;
    body: string;
    sessionKey: string | null;
    workspace?: string | null;
    model?: string | null;
  }): number {
    const result = this.db
      .query(
        `INSERT INTO tasks (kind, status, title, body, workspace, created_at, session_key, model, gate_rounds)
         VALUES (?, 'queued', ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        task.kind,
        task.title,
        task.body,
        task.workspace ?? null,
        nowIso(),
        task.sessionKey,
        task.model ?? null,
      );
    return Number(result.lastInsertRowid);
  }

  /** Место среди ещё не законченных задач, считая эту. 1 — сейчас её возьмут первой. */
  queueNumber(id: number): number {
    const row = this.db
      .query<{ n: number }, [number]>(
        `SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued', 'running') AND id <= ?`,
      )
      .get(id);
    return Number(row?.n ?? 0);
  }

  taskById(id: number): TaskDetail | null {
    const row = this.db.query<TaskSql, [number]>(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`).get(id);
    return row ? mapTask(row) : null;
  }

  listTasks(): TaskView[] {
    return this.db
      .query<TaskViewSql, []>(
        'SELECT id, kind, status, title, body, session_key, started_at FROM tasks ORDER BY id',
      )
      .all()
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        title: row.title,
        body: row.body,
        sessionKey: row.session_key,
        startedAt: row.started_at,
      }));
  }

  runningProcesses(): { id: number; pid: number | null }[] {
    return this.db
      .query<{ id: number; pid: number | null }, []>(`SELECT id, pid FROM tasks WHERE status = 'running' ORDER BY id`)
      .all();
  }

  /** queued → running и строка в task_runs. false — задачу уже забрали. */
  beginRun(id: number): boolean {
    const now = nowIso();
    const updated = this.db
      .query(`UPDATE tasks SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'`)
      .run(now, id);
    if (Number(updated.changes) !== 1) return false;
    this.db.query(`INSERT INTO task_runs (task_id, status, started_at, pid) VALUES (?, 'running', ?, NULL)`).run(id, now);
    return true;
  }

  /** false — задачу уже остановили, процесс запускать нельзя. */
  setPidIfRunning(id: number, pid: number): boolean {
    const updated = this.db.query(`UPDATE tasks SET pid = ? WHERE id = ? AND status = 'running'`).run(pid, id);
    if (Number(updated.changes) !== 1) return false;
    this.db.query(`UPDATE task_runs SET pid = ? WHERE task_id = ? AND finished_at IS NULL`).run(pid, id);
    return true;
  }

  setTaskSessionKey(id: number, sessionKey: string): void {
    this.db.query(`UPDATE tasks SET session_key = ? WHERE id = ?`).run(sessionKey, id);
  }

  /** Сессия Stop-хука, записанная не раньше старта задачи. */
  hasHookSince(sinceIso: string): boolean {
    const row = this.db
      .query<{ id: number }, [string]>(`SELECT id FROM sessions WHERE source = 'hook' AND created_at >= ? LIMIT 1`)
      .get(sinceIso);
    return row !== null;
  }

  /** Проверка пройдена: задача done и хеш дерева сохранён. */
  passGate(id: number, treeHash: string): boolean {
    const now = nowIso();
    const updated = this.db
      .query(`UPDATE tasks SET status = 'done', finished_at = ?, pid = NULL, tree_hash = ? WHERE id = ? AND status = 'running'`)
      .run(now, treeHash, id);
    this.db
      .query(`UPDATE task_runs SET status = 'done', finished_at = ?, exit_code = 0 WHERE task_id = ? AND finished_at IS NULL`)
      .run(now, id);
    return Number(updated.changes) === 1;
  }

  /**
   * Провал проверки. До limit-1 — снова queued с новым текстом.
   * На последнем круге — failed. stopped — задачу уже сняли.
   */
  failGate(id: number, nextBody: string, limit: number): 'retry' | 'giveup' | 'stopped' {
    const row = this.db
      .query<{ status: string; gate_rounds: number }, [number]>('SELECT status, gate_rounds FROM tasks WHERE id = ?')
      .get(id);
    if (!row || row.status !== 'running') return 'stopped';
    const next = row.gate_rounds + 1;
    const now = nowIso();
    if (next >= limit) {
      this.db
        .query(`UPDATE tasks SET status = 'failed', finished_at = ?, pid = NULL, gate_rounds = ? WHERE id = ? AND status = 'running'`)
        .run(now, next, id);
      this.db
        .query(`UPDATE task_runs SET status = 'failed', finished_at = ?, exit_code = 0 WHERE task_id = ? AND finished_at IS NULL`)
        .run(now, id);
      return 'giveup';
    }
    this.db
      .query(
        `UPDATE tasks SET status = 'queued', body = ?, started_at = NULL, finished_at = NULL, pid = NULL, gate_rounds = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(nextBody, next, id);
    this.db
      .query(`UPDATE task_runs SET status = 'done', finished_at = ?, exit_code = 0 WHERE task_id = ? AND finished_at IS NULL`)
      .run(now, id);
    return 'retry';
  }

  finishIfRunning(id: number, status: 'done' | 'failed', exitCode: number | null): boolean {
    const now = nowIso();
    const updated = this.db
      .query(`UPDATE tasks SET status = ?, finished_at = ?, pid = NULL WHERE id = ? AND status = 'running'`)
      .run(status, now, id);
    this.db
      .query(
        `UPDATE task_runs SET status = ?, finished_at = ?, exit_code = ? WHERE task_id = ? AND finished_at IS NULL`,
      )
      .run(status, now, exitCode, id);
    return Number(updated.changes) === 1;
  }

  markInterrupted(id: number): void {
    const now = nowIso();
    this.db
      .query(`UPDATE tasks SET status = 'interrupted', finished_at = ?, pid = NULL WHERE id = ? AND status = 'running'`)
      .run(now, id);
    this.db
      .query(`UPDATE task_runs SET status = 'interrupted', finished_at = ? WHERE task_id = ? AND finished_at IS NULL`)
      .run(now, id);
  }

  /** true — задача снова в очереди. Повторный вызов ничего не ставит. */
  requeueInterrupted(id: number): boolean {
    const updated = this.db
      .query(
        `UPDATE tasks SET status = 'queued', started_at = NULL, finished_at = NULL, pid = NULL
         WHERE id = ? AND status = 'interrupted'`,
      )
      .run(id);
    return Number(updated.changes) === 1;
  }

  cancelIfQueued(id: number): boolean {
    const updated = this.db
      .query(`UPDATE tasks SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'queued'`)
      .run(nowIso(), id);
    return Number(updated.changes) === 1;
  }

  /** Все running → cancelled. PID возвращаются те, что были до очистки колонки. */
  cancelRunning(): { id: number; pid: number | null }[] {
    const rows = this.runningProcesses();
    const now = nowIso();
    for (const row of rows) {
      this.db
        .query(`UPDATE tasks SET status = 'cancelled', finished_at = ?, pid = NULL WHERE id = ? AND status = 'running'`)
        .run(now, row.id);
      this.db
        .query(`UPDATE task_runs SET status = 'cancelled', finished_at = ? WHERE task_id = ? AND finished_at IS NULL`)
        .run(now, row.id);
    }
    return rows;
  }

  /** Один Claude, пока нет другого running. blocked — задачи, которые ждут подтверждения. */
  claimClaude(blocked: number[]): TaskDetail | null {
    return this.transaction(() => {
      const busy = this.db
        .query<{ id: number }, []>(
          `SELECT id FROM tasks WHERE status = 'running' AND kind IN ('claude', 'resume') LIMIT 1`,
        )
        .get();
      if (busy) return null;
      const rows = this.db
        .query<TaskSql, []>(
          `SELECT ${TASK_COLUMNS} FROM tasks WHERE status = 'queued' AND kind IN ('claude', 'resume') ORDER BY id`,
        )
        .all();
      const skip = new Set(blocked);
      for (const row of rows) {
        if (skip.has(row.id)) continue;
        if (!this.beginRun(row.id)) continue;
        return this.taskById(row.id);
      }
      return null;
    });
  }

  /** По одной задаче Grok на каталог, самые старые из очереди. */
  claimGroks(): TaskDetail[] {
    return this.transaction(() => {
      const running = this.db
        .query<{ workspace: string | null }, []>(
          `SELECT workspace FROM tasks WHERE status = 'running' AND kind = 'grok'`,
        )
        .all();
      const taken = new Set(running.map((row) => row.workspace ?? ''));
      const rows = this.db
        .query<TaskSql, []>(`SELECT ${TASK_COLUMNS} FROM tasks WHERE status = 'queued' AND kind = 'grok' ORDER BY id`)
        .all();
      const claimed: TaskDetail[] = [];
      for (const row of rows) {
        const key = row.workspace ?? '';
        if (taken.has(key)) continue;
        if (!this.beginRun(row.id)) continue;
        taken.add(key);
        const task = this.taskById(row.id);
        if (task) claimed.push(task);
      }
      return claimed;
    });
  }

  sessionByKey(sessionKey: string): SessionFile | null {
    const row = this.db
      .query<SessionFileSql, [string]>(
        `SELECT id, session_key, title, transcript_path FROM sessions
         WHERE session_key = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(sessionKey);
    if (!row) return null;
    return {
      id: row.id,
      sessionKey: row.session_key,
      title: row.title,
      transcriptPath: row.transcript_path,
    };
  }

  openForTask(chatId: string, action: string, taskId: number): PendingRow | null {
    const row = this.db
      .query<PendingSql, [string, string, number]>(
        `SELECT id, chat_id, token, action, task_id, session_id, expires_at, consumed_at
         FROM pending_inputs
         WHERE chat_id = ? AND action = ? AND task_id = ? AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, action, taskId);
    return row ? mapPending(row) : null;
  }

  insertPending(draft: PendingDraft): number {
    const result = this.db
      .query(
        `INSERT INTO pending_inputs (chat_id, token, action, task_id, session_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(draft.chatId, draft.token, draft.action, draft.taskId, draft.sessionId, nowIso(), draft.expiresAt);
    return Number(result.lastInsertRowid);
  }

  setPendingToken(id: number, token: string): void {
    this.db.query('UPDATE pending_inputs SET token = ? WHERE id = ?').run(token, id);
  }

  findPending(token: string): PendingRow | null {
    const row = this.db
      .query<PendingSql, [string]>(
        `SELECT id, chat_id, token, action, task_id, session_id, expires_at, consumed_at
         FROM pending_inputs WHERE token = ?`,
      )
      .get(token);
    return row ? mapPending(row) : null;
  }

  /** Последнее непринятое приглашение или подтверждение этого чата, в том числе просроченное. */
  openInput(chatId: string, action: string): PendingRow | null {
    const row = this.db
      .query<PendingSql, [string, string]>(
        `SELECT id, chat_id, token, action, task_id, session_id, expires_at, consumed_at
         FROM pending_inputs
         WHERE chat_id = ? AND action = ? AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(chatId, action);
    return row ? mapPending(row) : null;
  }

  consumeInput(id: number): void {
    this.db.query('UPDATE pending_inputs SET consumed_at = ? WHERE id = ?').run(nowIso(), id);
  }

  consumeOpen(chatId: string, action: string): void {
    this.db
      .query('UPDATE pending_inputs SET consumed_at = ? WHERE chat_id = ? AND action = ? AND consumed_at IS NULL')
      .run(nowIso(), chatId, action);
  }

  listSessionViews(): SessionView[] {
    return this.db
      .query<SessionViewSql, []>(
        `SELECT id, source, title, session_key, created_at, input_tokens, cache_tokens, output_tokens, model
         FROM sessions ORDER BY id DESC`,
      )
      .all()
      .map((row) => ({
        id: row.id,
        source: row.source,
        title: row.title,
        sessionKey: row.session_key,
        createdAt: row.created_at,
        inputTokens: row.input_tokens,
        cacheTokens: row.cache_tokens,
        outputTokens: row.output_tokens,
        model: row.model,
      }));
  }

  sessionById(id: number): SessionView | null {
    const row = this.db
      .query<SessionViewSql, [number]>(
        `SELECT id, source, title, session_key, created_at, input_tokens, cache_tokens, output_tokens, model
         FROM sessions WHERE id = ?`,
      )
      .get(id);
    if (!row) return null;
    return {
      id: row.id,
      source: row.source,
      title: row.title,
      sessionKey: row.session_key,
      createdAt: row.created_at,
      inputTokens: row.input_tokens,
      cacheTokens: row.cache_tokens,
      outputTokens: row.output_tokens,
      model: row.model,
    };
  }

  auditLines(): string[] {
    return this.db
      .query<AuditSql, []>('SELECT kind, detail FROM audit ORDER BY id')
      .all()
      .map((row) => `${row.kind}: ${row.detail}`);
  }

  sessions(): SessionRow[] {
    return this.db
      .query<SessionSql, []>('SELECT source, title, session_key FROM sessions ORDER BY id')
      .all()
      .map((row) => ({ source: row.source, title: row.title, sessionKey: row.session_key }));
  }
}

function mapTask(row: TaskSql): TaskDetail {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    title: row.title,
    body: row.body,
    workspace: row.workspace,
    sessionKey: row.session_key,
    pid: row.pid,
    model: row.model,
    startedAt: row.started_at,
    gateRounds: row.gate_rounds,
    treeHash: row.tree_hash,
  };
}

function mapPending(row: PendingSql): PendingRow {
  return {
    id: row.id,
    chatId: row.chat_id,
    token: row.token,
    action: row.action,
    taskId: row.task_id,
    sessionId: row.session_id,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
  };
}

const MIGRATE_V1 = `
ALTER TABLE sessions ADD COLUMN model TEXT;
ALTER TABLE pending_inputs ADD COLUMN session_id INTEGER;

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
`;

/** Кнопка «Продолжить» — ссылка на сессию, не JSON. */
const MIGRATE_V2 = `
ALTER TABLE outbox ADD COLUMN session_id INTEGER REFERENCES sessions (id);
`;

/** Кеш токенов отдельно от входа: в прогрессе видны оба числа. */
const MIGRATE_V3 = `
ALTER TABLE sessions ADD COLUMN cache_tokens INTEGER;
`;

function migrate(db: Database): void {
  const version = db.query<VersionSql, []>('PRAGMA user_version').get()?.user_version ?? 0;
  if (version === SCHEMA_VERSION) return;
  if (version !== 0 && version !== 1 && version !== 2 && version !== 3) {
    throw new Error(`dev-tg: unsupported schema version ${version}`);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (version === 0) db.exec(SCHEMA);
    if (version === 1) db.exec(MIGRATE_V1);
    if (version === 1 || version === 2) db.exec(MIGRATE_V2);
    if (version === 1 || version === 2 || version === 3) db.exec(MIGRATE_V3);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openStore(path: string): DevTgStore {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  const mode = db.query<JournalSql, []>('PRAGMA journal_mode = WAL').get()?.journal_mode;
  if (mode !== 'wal') throw new Error(`dev-tg: WAL was not enabled (${mode ?? 'unknown'})`);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return new DevTgStore(db);
}
