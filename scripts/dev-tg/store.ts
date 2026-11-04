/**
 * Хранилище моста: bun:sqlite, WAL, версия схемы в PRAGMA user_version (ADR-0047, п. 1).
 * Колонки только скалярные — JSON в этой базе запрещён так же, как в продукте.
 */
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;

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

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sent')),
  sent_parts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX outbox_pending ON outbox (id) WHERE status = 'pending';

CREATE TABLE pending_inputs (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  task_id INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  consumed_at TEXT
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  session_key TEXT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  transcript_path TEXT,
  source TEXT NOT NULL CHECK (source IN ('hook', 'manual'))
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
}

export interface SessionDraft {
  source: 'hook' | 'manual';
  sessionKey: string | null;
  transcriptPath: string | null;
  title: string;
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
}

interface SessionSql {
  source: string;
  title: string;
  session_key: string | null;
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

  insertOutbox(chatId: string, body: string): number {
    const result = this.db
      .query('INSERT INTO outbox (chat_id, body, status, sent_parts, created_at) VALUES (?, ?, \'pending\', 0, ?)')
      .run(chatId, body, nowIso());
    return Number(result.lastInsertRowid);
  }

  insertSession(session: SessionDraft): void {
    this.db
      .query(
        `INSERT INTO sessions (session_key, title, created_at, input_tokens, output_tokens, transcript_path, source)
         VALUES (?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(session.sessionKey, session.title, nowIso(), session.transcriptPath, session.source);
  }

  nextPending(): OutboxRow | null {
    const row = this.db
      .query<OutboxSql, []>(
        `SELECT id, chat_id, body, status, sent_parts, created_at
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
    };
  }

  setSentParts(id: number, parts: number): void {
    this.db.query('UPDATE outbox SET sent_parts = ? WHERE id = ?').run(parts, id);
  }

  markSent(id: number): void {
    this.db.query(`UPDATE outbox SET status = 'sent', sent_at = ? WHERE id = ?`).run(nowIso(), id);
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

function migrate(db: Database): void {
  const version = db.query<VersionSql, []>('PRAGMA user_version').get()?.user_version ?? 0;
  if (version === SCHEMA_VERSION) return;
  if (version !== 0) throw new Error(`dev-tg: unsupported schema version ${version}`);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(SCHEMA);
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
