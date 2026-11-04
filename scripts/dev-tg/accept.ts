/**
 * Принятие проверенной работы (ADR-0047, п. 5).
 *
 *   bun scripts/dev-tg/accept.ts <задача> <файл с сообщением коммита> [--state <база>] [--main <каталог>]
 *
 * Коммит в клоне, fast-forward в основной каталог, затем клон подтягивает тот же коммит.
 * Push нет. Хеш дерева должен совпасть с моментом прохождения проверки.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { changedPaths, gitRev, runGit, workTreeHash } from './gate';
import { openStore, repoRoot, statePath, type DevTgStore } from './store';

export interface AcceptResult {
  ok: boolean;
  message: string;
}

export async function acceptTask(input: {
  store: DevTgStore;
  taskId: number;
  messageFile: string;
  mainDir: string;
}): Promise<AcceptResult> {
  const task = input.store.taskById(input.taskId);
  if (!task) return { ok: false, message: 'Задача не найдена.' };
  if (!task.treeHash) return { ok: false, message: 'Принятие без проверки.' };
  if (!task.workspace) return { ok: false, message: 'У задачи нет каталога.' };
  if (!existsSync(input.messageFile)) return { ok: false, message: 'Нет файла с сообщением коммита.' };
  const clone = resolve(task.workspace);
  const main = resolve(input.mainDir);
  if (clone === main) return { ok: false, message: 'Клон и основной каталог — один и тот же.' };

  const current = await workTreeHash(clone);
  if (current !== task.treeHash) return { ok: false, message: 'Дерево изменилось после проверки.' };
  const cloneHead = await gitRev(clone);
  const mainHead = await gitRev(main);
  if (!cloneHead || !mainHead) return { ok: false, message: 'Не удалось прочитать HEAD.' };
  if (cloneHead !== mainHead) return { ok: false, message: 'Основной каталог и клон разошлись.' };

  const incoming = await changedPaths(clone);
  const dirty = await changedPaths(main);
  const shared: string[] = [];
  for (const path of incoming) {
    if (dirty.has(path)) shared.push(path);
  }
  if (shared.length > 0) {
    return { ok: false, message: `Основной каталог: незакоммиченные изменения тех же файлов (${shared.slice(0, 5).join(', ')}).` };
  }

  const added = await runGit(clone, ['add', '-A']);
  if (added.code !== 0) return { ok: false, message: 'Клон не добавил файлы.' };
  const committed = await runGit(clone, ['commit', '-F', resolve(input.messageFile)]);
  const commitText = `${committed.out}\n${committed.err}`;
  const empty = /nothing to commit|no changes added to commit/i.test(commitText);
  if (committed.code !== 0 && !empty) return { ok: false, message: 'Коммит в клоне не выполнен.' };

  const after = await gitRev(clone);
  if (!after) return { ok: false, message: 'Коммит клона не прочитан.' };
  if (after !== cloneHead) {
    const tree = await gitRev(clone, 'HEAD^{tree}');
    if (tree !== task.treeHash) return { ok: false, message: 'Коммит клона не совпал с проверенным деревом.' };
    const parent = await gitRev(clone, 'HEAD^');
    if (parent !== mainHead) return { ok: false, message: 'Коммит клона не продолжение main.' };
  }

  const fetched = await runGit(main, ['fetch', gitPath(clone), 'HEAD']);
  if (fetched.code !== 0) return { ok: false, message: 'Не удалось прочитать коммит клона.' };
  const merged = await runGit(main, ['merge', '--ff-only', 'FETCH_HEAD']);
  if (merged.code !== 0) return { ok: false, message: 'Fast-forward в main не выполнен.' };
  const update = await runGit(clone, ['fetch', gitPath(main), 'HEAD']);
  if (update.code !== 0) return { ok: false, message: 'Клон не обновлён.' };
  const forward = await runGit(clone, ['merge', '--ff-only', 'FETCH_HEAD']);
  if (forward.code !== 0) return { ok: false, message: 'Клон не обновлён.' };
  return { ok: true, message: `Принято ${after.slice(0, 12)}.` };
}

function gitPath(dir: string): string {
  return resolve(dir).replaceAll('\\', '/');
}

function option(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return null;
  return value;
}

function positionals(): string[] {
  const args = process.argv.slice(2);
  const found: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg || arg.startsWith('--')) {
      if (arg === '--state' || arg === '--main') i += 1;
      continue;
    }
    found.push(arg);
  }
  return found;
}

async function main(): Promise<number> {
  const [taskArg, messageFile] = positionals();
  const taskId = Number(taskArg);
  if (!taskArg || !Number.isInteger(taskId) || taskId <= 0 || !messageFile) {
    console.error('dev-tg: usage: accept.ts <task> <message-file> [--state db] [--main dir]');
    return 1;
  }
  const store = openStore(option('--state') ?? statePath());
  try {
    const result = await acceptTask({
      store,
      taskId,
      messageFile,
      mainDir: option('--main') ?? repoRoot(),
    });
    if (result.ok) console.log(result.message);
    else console.error(result.message);
    return result.ok ? 0 : 1;
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  process.exit(await main());
}
