/**
 * Экраны «Сессии» и «Прогресс» (ADR-0047, п. 6).
 * Строки короткие: результат читают с телефона. Прогресс — одно сообщение,
 * правка не чаще раза в 15 секунд.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { markdownToHtml } from './format';
import { INVITE_MS, LABEL_CONTINUE, REPLY_ROWS, TEXT, allocateInput, type BridgeReply } from './menu';
import type { DevTgStore, SessionView, TaskView } from './store';
import { DevTelegram, isBenignEdit } from './telegram';

export const PROGRESS_EDIT_INTERVAL_MS = 15_000;

const PROGRESS_ID = 'progress_message_id';
const PROGRESS_AT = 'progress_edited_at';
const PROGRESS_BODY = 'progress_body';

export interface StepCounts {
  done: number;
  open: number;
}

export interface CloneSnapshot {
  ok: boolean;
  files: number;
  latestMs: number | null;
}

export interface DayTokens {
  claudeIn: number;
  claudeCache: number;
  claudeOut: number;
  grokIn: number;
  grokCache: number;
  grokOut: number;
}

export function countSteps(markdown: string): StepCounts {
  let done = 0;
  let open = 0;
  for (const raw of markdown.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^\s*-\s+\[[xX]\]\s+/.test(line)) done += 1;
    else if (/^\s*-\s+\[ \]\s+/.test(line)) open += 1;
  }
  return { done, open };
}

export function readSteps(path: string): StepCounts {
  try {
    return countSteps(readFileSync(path, 'utf8'));
  } catch {
    return { done: 0, open: 0 };
  }
}

export function dayTokenTotals(sessions: SessionView[], nowMs: number): DayTokens {
  const day = localDay(nowMs);
  const totals: DayTokens = { claudeIn: 0, claudeCache: 0, claudeOut: 0, grokIn: 0, grokCache: 0, grokOut: 0 };
  for (const session of sessions) {
    const at = Date.parse(session.createdAt);
    if (Number.isNaN(at) || localDay(at) !== day) continue;
    const model = session.model?.toLowerCase();
    if (model !== 'claude' && model !== 'grok') continue;
    if (model === 'claude') {
      totals.claudeIn += session.inputTokens ?? 0;
      totals.claudeCache += session.cacheTokens ?? 0;
      totals.claudeOut += session.outputTokens ?? 0;
    } else {
      totals.grokIn += session.inputTokens ?? 0;
      totals.grokCache += session.cacheTokens ?? 0;
      totals.grokOut += session.outputTokens ?? 0;
    }
  }
  return totals;
}

/** `git status` каталога клона: сколько файлов изменено и когда менялся последний. */
export function cloneSnapshot(dir: string): CloneSnapshot {
  try {
    const result = Bun.spawnSync(['git', 'status', '--porcelain', '-uall'], {
      cwd: dir,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (result.exitCode !== 0) return { ok: false, files: 0, latestMs: null };
    const text = new TextDecoder().decode(result.stdout);
    const paths = text
      .split('\n')
      .map((line) => porcelainPath(line.replace(/\r$/, '')))
      .filter((path): path is string => path !== null);
    let latestMs: number | null = null;
    const sample = paths.length > 1000 ? paths.slice(0, 1000) : paths;
    for (const path of sample) {
      try {
        const stamp = statSync(join(dir, path)).mtimeMs;
        if (latestMs === null || stamp > latestMs) latestMs = stamp;
      } catch {
        // Файл уже удалён — в счётчике остаётся, времени нет.
      }
    }
    return { ok: true, files: paths.length, latestMs };
  } catch {
    return { ok: false, files: 0, latestMs: null };
  }
}

export function renderSessions(sessions: SessionView[], shown: number): string {
  if (sessions.length === 0) return TEXT.noSessions;
  const lines = ['Сессии'];
  for (const session of sessions.slice(0, shown)) {
    lines.push(formatStamp(Date.parse(session.createdAt)), clip(session.title, 80), tokenLabel(session));
    lines.push('');
  }
  if (sessions.length > shown) lines.push(`Показаны последние ${shown}.`);
  return lines.join('\n').trim();
}

export function sessionsReply(store: DevTgStore, chatId: string, nowMs: number): BridgeReply {
  const sessions = store.listSessionViews();
  const shown = sessions.slice(0, 8);
  const expiresAt = new Date(nowMs + INVITE_MS).toISOString();
  const inline = shown.map((session) => [
    {
      text: LABEL_CONTINUE,
      data: allocateInput(store, {
        chatId,
        action: 'resume_ask',
        taskId: null,
        sessionId: session.id,
        expiresAt,
      }),
    },
  ]);
  return { text: renderSessions(sessions, 8), ...(inline.length > 0 ? { inline } : {}) };
}

export function renderProgress(input: {
  tasks: TaskView[];
  steps: StepCounts;
  tokens: DayTokens;
  clone: CloneSnapshot;
  nowMs: number;
  tool: string | null;
}): string {
  const running = input.tasks.filter((task) => task.status === 'running');
  const queued = input.tasks.filter((task) => task.status === 'queued');
  const lines = ['Прогресс'];
  const current = running[0];
  if (!current) lines.push('Задача: нет');
  else lines.push(`Задача: #${current.id} ${clip(current.title, 60)}`);
  if (current?.startedAt) {
    const started = Date.parse(current.startedAt);
    if (!Number.isNaN(started)) {
      const mins = Math.max(0, Math.floor((input.nowMs - started) / 60_000));
      lines.push(`Идёт ${mins} мин`);
    }
  }
  if (input.tool) lines.push(`Инструмент: ${clip(input.tool, 40)}`);
  if (running.length > 1) lines.push(`Ещё выполняется: ${running.length - 1}`);
  lines.push(`Очередь: ${queued.length}`);
  for (const task of queued.slice(0, 3)) lines.push(`#${task.id} ${clip(task.title, 60)}`);
  if (queued.length > 3) lines.push(`и ещё ${queued.length - 3}`);
  lines.push(cloneLine(input.clone));
  lines.push(`Шаги: выполнено ${input.steps.done}, открыто ${input.steps.open}`);
  lines.push('Токены сегодня');
  lines.push(tokenLine('Claude', input.tokens.claudeIn, input.tokens.claudeCache, input.tokens.claudeOut));
  lines.push(tokenLine('Grok', input.tokens.grokIn, input.tokens.grokCache, input.tokens.grokOut));
  return lines.join('\n');
}

export function collectProgress(store: DevTgStore, progressFile: string, cloneDir: string, nowMs: number): string {
  const tasks = store.listTasks();
  const running = tasks.find((task) => task.status === 'running');
  return renderProgress({
    tasks,
    steps: readSteps(progressFile),
    tokens: dayTokenTotals(store.listSessionViews(), nowMs),
    clone: cloneSnapshot(cloneDir),
    nowMs,
    tool: running ? store.getKv(`tool:${running.id}`) : null,
  });
}

export async function publishProgress(options: {
  store: DevTgStore;
  telegram: DevTelegram;
  chatId: string;
  text: string;
  nowMs: number;
  signal?: AbortSignal;
}): Promise<void> {
  const messageId = options.store.getKv(PROGRESS_ID);
  const previous = options.store.getKv(PROGRESS_BODY);
  const editedAt = Number(options.store.getKv(PROGRESS_AT) ?? 0);
  if (messageId && previous === options.text) return;
  if (messageId && options.nowMs - editedAt < PROGRESS_EDIT_INTERVAL_MS) return;

  const html = markdownToHtml(options.text);
  try {
    if (!messageId) {
      const id = await options.telegram.sendMessage(options.chatId, html, true, options.signal, { reply: REPLY_ROWS });
      options.store.setKv(PROGRESS_ID, String(id));
    } else {
      await options.telegram.editMessageText(options.chatId, Number(messageId), html, true, options.signal);
    }
  } catch (error) {
    if (!isBenignEdit(error)) throw error;
  }
  options.store.setKv(PROGRESS_BODY, options.text);
  options.store.setKv(PROGRESS_AT, String(options.nowMs));
}

function cloneLine(clone: CloneSnapshot): string {
  if (!clone.ok) return 'Клон: нет данных';
  if (clone.files === 0) return 'Клон: нет изменений';
  const when = clone.latestMs === null ? '' : `, последнее ${formatStamp(clone.latestMs)}`;
  return `Клон: ${pluralFiles(clone.files)}${when}`;
}

function tokenLine(name: string, input: number, cache: number, output: number): string {
  return `${name} вход ${input}, кеш ${cache}, выход ${output}`;
}

function tokenLabel(session: SessionView): string {
  if (session.inputTokens === null && session.outputTokens === null) return 'токены нет';
  return `токены ${session.inputTokens ?? 0}+${session.outputTokens ?? 0}`;
}

function pluralFiles(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} файл`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} файла`;
  return `${count} файлов`;
}

function localDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatStamp(ms: number): string {
  if (Number.isNaN(ms)) return '—';
  const date = new Date(ms);
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function clip(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function porcelainPath(line: string): string | null {
  if (line.length < 4) return null;
  let path = line.slice(3);
  const arrow = path.lastIndexOf(' -> ');
  if (arrow >= 0) path = path.slice(arrow + 4);
  if (path.startsWith('"') && path.endsWith('"') && path.length >= 2) path = path.slice(1, -1);
  return path || null;
}
