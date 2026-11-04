/**
 * Проверка без модели (ADR-0047, п. 5). Вручную и из моста.
 *
 *   bun scripts/dev-tg/gate.ts <каталог> [--allow-deps]
 *
 * Итог — файл и те же строки в stdout, не длиннее 30. Код 0 — можно принимать.
 * Сводка пишется в `.cache/dev-tg/` каталога: этот путь в gitignore и не меняет хеш дерева.
 */
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killTree } from './runner';

export const SUMMARY_LINES = 30;
export const GATE_ATTEMPTS = 3;

const CODE_EXT = /\.(?:ts|tsx|js|mjs|cjs)$/;
const SKIP_LINE = /^\s*(?:it|test|describe|suite)\.(?:skip|todo)\b|^\s*(?:xit|xtest|xdescribe)\b/;
const JSON_FIELD = /^\s*\w+\s+Json\??\b/;
const SCALAR_ARRAY = /^\s*\w+\s+(?:String|Int|BigInt|Float|Decimal|Boolean|DateTime|Bytes|Json)\[\]/;
const THRESHOLD_LINE = /\b(?:lines|functions):\s*\d+(?:\.\d+)?/;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const MIGRATION = /(?:^|\/)prisma\/migrations\/[^/]+\/migration\.sql$/;
const NEAR = 80;

const ROOT_DIRS = new Set(['packages', 'docs', 'scripts', 'deploy', 'firmware', '.github', '.claude', '.agents']);
const ROOT_FILES = new Set([
  'package.json',
  'bun.lock',
  'bun.lockb',
  'bunfig.toml',
  'tsconfig.json',
  'docker-compose.yml',
  'docker-compose.test.yml',
  'CLAUDE.md',
  'README.md',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.env.example',
  '.npmrc',
  '.prettierrc',
  '.prettierignore',
]);

export interface FileDiff {
  path: string;
  status: 'A' | 'M' | 'D';
  added: string[];
  removed: string[];
}

export interface Finding {
  code: 'deps' | 'json' | 'scalar' | 'skip' | 'coverage' | 'transaction' | 'cyrillic' | 'migration' | 'foreign';
  message: string;
}

export interface TestFailure {
  file: string;
  name: string;
}

export interface FlakyEntry {
  file: string;
  name: string;
  reason: string;
}

export interface CommandOutput {
  code: number;
  output: string;
}

export interface GateCommands {
  typecheck(): Promise<CommandOutput>;
  test(): Promise<CommandOutput>;
  retest(file: string, name: string): Promise<CommandOutput>;
}

export interface GateResult {
  ok: boolean;
  summary: string;
  treeHash: string | null;
  exitCode: number;
}

export interface GateOptions {
  dir: string;
  allowDeps: boolean;
  base?: string;
  summaryPath?: string;
  flakyPath?: string;
  signal?: AbortSignal;
  commands?: GateCommands;
  /** Задан — git не читаем. Пустой массив значит «дифф чистый». */
  diff?: FileDiff[];
  /** Задан, в том числе null — хеш не снимаем. */
  treeHash?: string | null;
}

export function bodyAllowsDeps(body: string): boolean {
  return body.split(/\r?\n/).some((line) => line.trim() === '--allow-deps');
}

export function reviewDiff(files: FileDiff[], allowDeps: boolean): Finding[] {
  const found: Finding[] = [];
  for (const file of files) {
    const path = normalize(file.path);
    if (!allowDeps && isManifest(path) && file.status !== 'D') {
      found.push({ code: 'deps', message: `зависимости: ${path}` });
    }
    if (isSchema(path)) {
      for (const line of codeLines(file.added)) {
        if (JSON_FIELD.test(line)) {
          found.push({ code: 'json', message: `Json в ${path}` });
          break;
        }
      }
      for (const line of codeLines(file.added)) {
        if (SCALAR_ARRAY.test(line)) {
          found.push({ code: 'scalar', message: `массив скаляров в ${path}` });
          break;
        }
      }
    }
    if (isCode(path) && !isBridge(path) && codeLines(file.added).some((line) => SKIP_LINE.test(line))) {
      found.push({ code: 'skip', message: `.skip в ${path}` });
    }
    if (thresholdChanged(file)) found.push({ code: 'coverage', message: `порог покрытия в ${path}` });
    if (transactionAudit(file)) found.push({ code: 'transaction', message: `$transaction с audit.write в ${path}` });
    if (cyrillic(file)) found.push({ code: 'cyrillic', message: `кириллица в ${path}` });
    if (isAcceptedMigration(file)) found.push({ code: 'migration', message: `принятая миграция ${path}` });
    if (file.status !== 'D' && isForeign(path)) found.push({ code: 'foreign', message: `посторонний файл ${path}` });
  }
  return found;
}

export function riskyFiles(files: FileDiff[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    if (file.status === 'D') continue;
    if (isRisky(file)) found.push(normalize(file.path));
  }
  return found;
}

export function diffStat(files: FileDiff[]): string {
  let added = 0;
  let removed = 0;
  for (const file of files) {
    added += file.added.length;
    removed += file.removed.length;
  }
  return `файлов ${files.length}, +${added} -${removed}`;
}

export function formatSummary(input: {
  ok: boolean;
  failures: string[];
  coverage: string | null;
  stat: string;
  risky: string[];
}): string {
  const lines: string[] = [input.ok ? 'Проверка: пройдена' : 'Проверка: не пройдена'];
  if (input.failures.length === 0) lines.push('Замечаний нет.');
  else {
    lines.push('Упало:');
    for (const failure of input.failures) lines.push(`- ${failure}`);
  }
  lines.push(`Покрытие: ${input.coverage ?? 'нет'}`);
  lines.push(`Дифф: ${input.stat}`);
  lines.push('Рискованные:');
  if (input.risky.length === 0) lines.push('- нет');
  else for (const path of input.risky) lines.push(`- ${path}`);
  if (lines.length <= SUMMARY_LINES) return lines.join('\n');
  const hidden = lines.length - (SUMMARY_LINES - 1);
  return [...lines.slice(0, SUMMARY_LINES - 1), `… ещё ${hidden}`].join('\n');
}

export function parseTestFailures(output: string): TestFailure[] {
  const found: TestFailure[] = [];
  let file = '';
  const clean = output.replace(/\u001b\[[0-9;]*m/g, '');
  for (const raw of clean.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^(.+\.(?:spec|test)\.tsx?):$/.exec(line);
    if (header?.[1]) {
      file = normalize(header[1]);
      continue;
    }
    const fail = /^\(fail\)\s+(.+?)(?:\s+\[\d+(?:\.\d+)?m?s\])?\s*$/.exec(line);
    const name = fail?.[1]?.trim();
    if (!name) continue;
    found.push({ file, name });
  }
  const uniq = new Map<string, TestFailure>();
  for (const item of found) uniq.set(`${item.file}\0${item.name}`, item);
  return [...uniq.values()];
}

export function parseCoverage(output: string): string | null {
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('Coverage:')) continue;
    return line.replace(/^Coverage:\s*/, '').replace(/\s+\(report:.*\)$/, '');
  }
  return null;
}

export function loadFlaky(path: string): FlakyEntry[] {
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const items: FlakyEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [file, name, reason] = line.split('\t');
    if (!file || !name || !reason) continue;
    items.push({ file: normalize(file), name, reason });
  }
  return items;
}

export function defaultFlakyPath(): string {
  return fileURLToPath(new URL('./flaky-tests.txt', import.meta.url));
}

export async function runGit(
  dir: string,
  args: string[],
  extra: Record<string, string> = {},
): Promise<{ code: number; out: string; err: string }> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  const proc = Bun.spawn(['git', ...args], {
    cwd: dir,
    env: { ...env, ...extra },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out, err };
}

export async function gitRev(dir: string, ref = 'HEAD'): Promise<string | null> {
  const result = await runGit(dir, ['rev-parse', ref]);
  if (result.code !== 0) return null;
  const sha = result.out.trim();
  return /^[0-9a-f]{40}$/i.test(sha) ? sha : null;
}

/** Хеш дерева, каким его закоммитит `git add -A`. Индекс каталога не трогает. */
export async function workTreeHash(dir: string): Promise<string | null> {
  const index = join(tmpdir(), `dev-tg-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.index`);
  try {
    const read = await runGit(dir, ['read-tree', 'HEAD'], { GIT_INDEX_FILE: index });
    if (read.code !== 0) return null;
    const added = await runGit(dir, ['add', '-A'], { GIT_INDEX_FILE: index });
    if (added.code !== 0) return null;
    const tree = await runGit(dir, ['write-tree'], { GIT_INDEX_FILE: index });
    if (tree.code !== 0) return null;
    const hash = tree.out.trim();
    return /^[0-9a-f]{40}$/i.test(hash) ? hash : null;
  } finally {
    try {
      unlinkSync(index);
    } catch {
      // Индекса уже нет.
    }
  }
}

export async function changedPaths(dir: string): Promise<Set<string>> {
  const names = new Set<string>();
  const listed = await Promise.all([
    runGit(dir, ['diff', '--name-only', '-z', 'HEAD']),
    runGit(dir, ['diff', '--name-only', '--cached', '-z', 'HEAD']),
    runGit(dir, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  for (const result of listed) {
    if (result.code !== 0) continue;
    for (const name of result.out.split('\0')) {
      if (name) names.add(normalize(name));
    }
  }
  return names;
}

export async function collectDiff(dir: string, base: string): Promise<FileDiff[]> {
  const listed = await runGit(dir, ['diff', '--name-status', '--no-renames', base]);
  const files = new Map<string, FileDiff>();
  if (listed.code === 0) {
    for (const raw of listed.out.split(/\r?\n/)) {
      const tab = raw.indexOf('\t');
      if (tab < 0) continue;
      const status = raw.slice(0, tab);
      const path = normalize(unquoteGit(raw.slice(tab + 1)));
      if (!path) continue;
      const kind = status.startsWith('A') ? 'A' : status.startsWith('D') ? 'D' : 'M';
      files.set(path, { path, status: kind, added: [], removed: [] });
    }
  }
  for (const file of files.values()) {
    if (file.status === 'D') continue;
    const patch = await runGit(dir, ['diff', '--no-color', '--unified=0', base, '--', file.path]);
    if (patch.code !== 0) continue;
    const parsed = parsePatch(patch.out);
    file.added = parsed.added;
    file.removed = parsed.removed;
  }
  const untracked = await runGit(dir, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (untracked.code === 0) {
    for (const raw of untracked.out.split('\0')) {
      if (!raw) continue;
      const path = normalize(raw);
      if (files.has(path)) continue;
      files.set(path, { path, status: 'A', added: await readLines(dir, path), removed: [] });
    }
  }
  return [...files.values()];
}

export async function runGate(options: GateOptions): Promise<GateResult> {
  const signal = options.signal;
  if (signal?.aborted) {
    const summary = formatSummary({
      ok: false,
      failures: ['остановлена'],
      coverage: null,
      stat: 'файлов 0, +0 -0',
      risky: [],
    });
    return { ok: false, summary, treeHash: null, exitCode: 1 };
  }
  const commands = options.commands ?? realCommands(options.dir, signal);
  const typecheck = await commands.typecheck();
  const tested = await commands.test();
  const failures: string[] = [];
  if (typecheck.code !== 0) failures.push(`typecheck, код ${typecheck.code}`);
  let coverage = parseCoverage(tested.output) ?? parseCoverage(typecheck.output);
  const flaky = loadFlaky(options.flakyPath ?? defaultFlakyPath());
  const failed = parseTestFailures(tested.output);
  if (tested.code !== 0 || failed.length > 0) {
    const unknown = failed.filter((item) => !isKnownFlaky(item, flaky));
    if (failed.length === 0 || unknown.length > 0) {
      if (failed.length === 0) failures.push(`тесты, код ${tested.code}`);
      for (const item of failed) failures.push(testLabel(item));
    } else {
      for (const item of failed) {
        if (!item.file) {
          failures.push(testLabel(item));
          continue;
        }
        const again = await commands.retest(item.file, item.name);
        coverage = parseCoverage(again.output) ?? coverage;
        const againFailed = parseTestFailures(again.output);
        if (again.code !== 0 || againFailed.length > 0) failures.push(testLabel(item));
      }
    }
  }
  const base = options.base ?? (await defaultBase(options.dir));
  const diff = options.diff ?? (await collectDiff(options.dir, base));
  for (const finding of reviewDiff(diff, options.allowDeps)) failures.push(finding.message);
  const treeHash = options.treeHash !== undefined ? options.treeHash : await workTreeHash(options.dir);
  if (!treeHash) failures.push('хеш дерева не снят');
  const summary = formatSummary({
    ok: failures.length === 0,
    failures,
    coverage,
    stat: diffStat(diff),
    risky: riskyFiles(diff),
  });
  const summaryPath = options.summaryPath ?? join(options.dir, '.cache', 'dev-tg', 'gate-summary.txt');
  try {
    mkdirSync(dirname(summaryPath), { recursive: true });
    writeFileSync(summaryPath, summary);
  } catch {
    // Сводка всё равно уходит в stdout и в чат.
  }
  return { ok: failures.length === 0, summary, treeHash, exitCode: failures.length === 0 ? 0 : 1 };
}

function realCommands(dir: string, signal: AbortSignal | undefined): GateCommands {
  const run = (args: string[]) => spawnCommand(dir, args, signal);
  return {
    typecheck: () => run([process.execPath, 'run', 'typecheck']),
    test: () => run([process.execPath, 'run', 'test']),
    retest: (file, name) =>
      run([process.execPath, 'test', '--timeout', '30000', file, '-t', `^${escapeRegExp(name)}$`]),
  };
}

async function spawnCommand(dir: string, args: string[], signal: AbortSignal | undefined): Promise<CommandOutput> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  const proc = Bun.spawn(args, {
    cwd: dir,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const onAbort = (): void => {
    void killTree(proc.pid);
  };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort);
  try {
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, output: `${out}\n${err}` };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function defaultBase(dir: string): Promise<string> {
  const head = await runGit(dir, ['rev-parse', '--verify', 'HEAD']);
  return head.code === 0 ? 'HEAD' : 'main';
}

function isKnownFlaky(failure: TestFailure, list: FlakyEntry[]): boolean {
  const file = normalize(failure.file);
  if (!file) return false;
  return list.some((item) => file.endsWith(item.file) && failure.name.includes(item.name));
}

function testLabel(failure: TestFailure): string {
  return failure.file ? `тест: ${failure.name} (${failure.file})` : `тест: ${failure.name}`;
}

function parsePatch(patch: string): { added: string[]; removed: string[] } {
  const added: string[] = [];
  const removed: string[] = [];
  for (const raw of patch.split(/\n/)) {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('@@')) {
      continue;
    }
    if (line.startsWith('+')) added.push(line.slice(1));
    else if (line.startsWith('-')) removed.push(line.slice(1));
  }
  return { added, removed };
}

async function readLines(dir: string, path: string): Promise<string[]> {
  try {
    const file = Bun.file(join(dir, path));
    if (file.size > 1_000_000) return [];
    const text = await file.text();
    if (text.includes('\0')) return [];
    const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines;
  } catch {
    return [];
  }
}

function unquoteGit(path: string): string {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  return path.slice(1, -1).replaceAll('\\n', '\n').replaceAll('\\t', '\t').replaceAll('\\\\', '\\');
}

function normalize(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '');
}

function isBridge(path: string): boolean {
  return path === 'scripts/dev-tg' || path.startsWith('scripts/dev-tg/');
}

function isSpec(path: string): boolean {
  return /\.spec\.tsx?$/.test(path);
}

function isCode(path: string): boolean {
  return CODE_EXT.test(path);
}

function isSchema(path: string): boolean {
  return path.endsWith('schema.prisma');
}

function isManifest(path: string): boolean {
  const base = path.split('/').pop() ?? '';
  return base === 'package.json' || base === 'bun.lock' || base === 'bun.lockb';
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('{/*');
}

function codeLines(lines: string[]): string[] {
  return lines.filter((line) => !isCommentLine(line));
}

function thresholdChanged(file: FileDiff): boolean {
  if (normalize(file.path) !== 'scripts/test.ts') return false;
  const before = file.removed.filter((line) => THRESHOLD_LINE.test(line)).map((line) => line.trim());
  const after = file.added.filter((line) => THRESHOLD_LINE.test(line)).map((line) => line.trim());
  return before.join('|') !== after.join('|');
}

function transactionAudit(file: FileDiff): boolean {
  const path = normalize(file.path);
  if (!isCode(path) || isBridge(path) || isSpec(path)) return false;
  const lines = codeLines(file.added);
  const tx: number[] = [];
  const audit: number[] = [];
  lines.forEach((line, index) => {
    if (line.includes('$transaction')) tx.push(index);
    if (line.includes('audit.write')) audit.push(index);
  });
  return tx.some((left) => audit.some((right) => Math.abs(left - right) <= NEAR));
}

function cyrillic(file: FileDiff): boolean {
  const path = normalize(file.path);
  if (isSpec(path) || !isCode(path)) return false;
  const watched = path.startsWith('packages/client/src/') || path.startsWith('packages/server/src/modules/reports/');
  if (!watched) return false;
  return file.added.some((line) => CYRILLIC.test(line) && !isCommentLine(line));
}

function isAcceptedMigration(file: FileDiff): boolean {
  const path = normalize(file.path);
  if (!MIGRATION.test(path)) return false;
  return file.status === 'M' || file.status === 'D';
}

function isSecret(path: string): boolean {
  const base = path.split('/').pop() ?? '';
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return true;
  if (base.endsWith('.pem') || base.endsWith('.key')) return true;
  if (path === '.hwid.dev.json' || path === 'licenses/registry.jsonl' || path.startsWith('licenses/private/')) return true;
  return false;
}

function isForeign(path: string): boolean {
  if (path.split('/').includes('..')) return true;
  if (isSecret(path)) return true;
  const top = path.split('/')[0] ?? '';
  if (path.includes('/')) return !ROOT_DIRS.has(top);
  return !ROOT_FILES.has(path);
}

function isRisky(file: FileDiff): boolean {
  const path = normalize(file.path).toLowerCase();
  if (path.endsWith('schema.prisma')) return true;
  if (path.includes('/prisma/migrations/')) return true;
  if (path.includes('/access/') || path.includes('/permissions')) return true;
  if (path.startsWith('deploy/') || path.includes('/deploy/')) return true;
  if (path.includes('/sip/') || path.includes('/intercom/')) return true;
  const normal = normalize(file.path);
  if (isBridge(normal) || isSpec(normal) || !isCode(normal)) return false;
  return codeLines(file.added).some((line) => line.includes('$transaction') || line.includes('withDomainEvents'));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function option(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) return null;
  return value;
}

async function main(): Promise<number> {
  const dir = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  if (!dir) {
    console.error('dev-tg: usage: gate.ts <dir> [--allow-deps]');
    return 1;
  }
  const result = await runGate({
    dir,
    allowDeps: process.argv.includes('--allow-deps'),
    base: option('--base') ?? undefined,
    summaryPath: option('--summary') ?? undefined,
  });
  console.log(result.summary);
  return result.exitCode;
}

if (import.meta.main) {
  process.exit(await main());
}
