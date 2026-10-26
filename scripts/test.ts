/**
 * Запуск тестов (ADR-0037, шаг 202).
 *
 *   bun run test                  всё, кроме load: потоки по ядрам, покрытие и его порог
 *   bun run test -- <пути…>       только эти файлы/каталоги, без порога покрытия
 *   bun run test:load             замеры скорости (*.load.spec.ts), по одному файлу
 *   bun run test:all              оба подряд
 *
 * До `bun test`: тестовая база отвечает (иначе — команда, как её поднять, а не
 * сотни упавших файлов) и шаблон с миграциями готов — один раз, а не гонкой в
 * каждом потоке; имя шаблона уходит потокам в TEST_DATABASE_TEMPLATE.
 */
import { availableParallelism } from 'node:os';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { prepareTestTemplate, testServerReachable } from '../packages/server/src/testing/e2e-database';
import { applyTestDatabaseEnv } from '../packages/server/src/testing/test-databases';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const COVERAGE_DIR = 'coverage';
const TIMEOUT_MS = '30000';
/** Больше 8 потоков выигрыша не дают (ADR-0037: 8 — 108 с, 12 — 102 с), а соединений с базой — всё больше. */
const MAX_PARALLEL = 8;

/**
 * Порог покрытия полного прогона — чуть ниже достигнутого (2026-10-23): падение
 * покрытия видно сразу, а не через месяц. Поднимать вслед за покрытием, не
 * опускать ради шага. Клиент не входит: компоненты проверяет `ui:check`.
 */
const COVERAGE_THRESHOLDS: Record<string, { lines: number; functions: number }> = {
  server: { lines: 98, functions: 97 },
  shared: { lines: 98.5, functions: 96 },
};
/**
 * Не входит в порог: подделки и помощники тестов, сгенерированный клиент
 * Prisma (их уже отсекает bunfig.toml), и словарь текстов интерфейса — его
 * функции (`welcomeMessage(name)`) зовут только компоненты клиента.
 */
const COVERAGE_IGNORED = [/\/testing\//, /\/generated\//, /\.spec\.tsx?$/, /\/shared\/src\/messages\/ui\.ts$/];

const argv = process.argv.slice(2).filter((arg) => arg !== '--');
const mode = argv.includes('--all') ? 'all' : argv.includes('--load') ? 'load' : 'unit';
const paths = argv.filter((arg) => !arg.startsWith('--'));

applyTestDatabaseEnv();

const started = performance.now();
let exitCode = 0;
if (mode !== 'load') exitCode = await runUnit();
if (exitCode === 0 && mode !== 'unit') exitCode = await runLoad();
console.log(`\nTests finished in ${((performance.now() - started) / 1000).toFixed(0)} s`);
process.exit(exitCode);

async function runUnit(): Promise<number> {
  const template = await prepareServer('TEST_DATABASE_URL', 'TEST_DATABASE_TEMPLATE');
  if (!template) return 1;

  const parallel = Number(process.env.TEST_PARALLEL) || Math.min(MAX_PARALLEL, availableParallelism());
  const full = paths.length === 0;
  const args = ['test', '--timeout', TIMEOUT_MS, `--parallel=${parallel}`, '--path-ignore-patterns=**/*.load.spec.ts'];
  if (full) {
    // Старый отчёт не должен пройти порог за упавший прогон.
    await rm(`${ROOT}/${COVERAGE_DIR}`, { recursive: true, force: true });
    args.push('--coverage', '--coverage-reporter=lcov', `--coverage-dir=${COVERAGE_DIR}`);
  }
  args.push(...paths);

  console.log(`bun test: ${parallel} workers${full ? ', coverage' : ''}`);
  const code = await bunTest(args);
  if (code !== 0 || !full) return code;
  return checkCoverage();
}

async function runLoad(): Promise<number> {
  const template = await prepareServer('TEST_LOAD_DATABASE_URL', 'TEST_LOAD_DATABASE_TEMPLATE');
  if (!template) return 1;
  // По одному файлу: под соседними потоками замер показывал бы загрузку машины.
  return bunTest(['test', '--timeout', TIMEOUT_MS, ...(paths.length > 0 ? paths : ['.load.spec.ts'])]);
}

/** Сервер отвечает и шаблон готов; имя шаблона — в окружение потоков. Нет — сообщение и null. */
async function prepareServer(urlVariable: string, templateVariable: string): Promise<string | null> {
  const serverUrl = process.env[urlVariable]!;
  if (!(await testServerReachable(serverUrl))) {
    const { host } = new URL(serverUrl);
    console.error(
      `Test database is not reachable at ${host} (${urlVariable}).\n` +
        'Start the test databases once:  docker compose -f docker-compose.test.yml up -d --wait',
    );
    return null;
  }
  const started = performance.now();
  const template = await prepareTestTemplate(serverUrl, { sweep: true });
  if (template.built) {
    console.log(`Test DB template built in ${((performance.now() - started) / 1000).toFixed(1)} s (${template.name})`);
  }
  process.env[templateVariable] = template.name;
  return template.name;
}

async function bunTest(args: string[]): Promise<number> {
  const child = Bun.spawn([process.execPath, ...args], { cwd: ROOT, env: process.env, stdio: ['inherit', 'inherit', 'inherit'] });
  return child.exited;
}

interface FileCoverage {
  readonly path: string;
  linesFound: number;
  linesHit: number;
  functionsFound: number;
  functionsHit: number;
}

/** Итог покрытия по пакетам одной строкой; ниже порога — файлы, где больше всего непокрытых строк. */
async function checkCoverage(): Promise<number> {
  const report = Bun.file(`${ROOT}/${COVERAGE_DIR}/lcov.info`);
  if (!(await report.exists())) {
    console.error(`Coverage report ${COVERAGE_DIR}/lcov.info was not written`);
    return 1;
  }
  const files = parseLcov(await report.text()).filter((file) => !COVERAGE_IGNORED.some((pattern) => pattern.test(file.path)));

  const failures: string[] = [];
  const summary: string[] = [];
  for (const [pkg, threshold] of Object.entries(COVERAGE_THRESHOLDS)) {
    const own = files.filter((file) => file.path.includes(`packages/${pkg}/`));
    const lines = percent(sum(own, 'linesHit'), sum(own, 'linesFound'));
    const functions = percent(sum(own, 'functionsHit'), sum(own, 'functionsFound'));
    summary.push(`${pkg} ${lines.toFixed(1)}% lines · ${functions.toFixed(1)}% funcs`);
    if (lines < threshold.lines || functions < threshold.functions) {
      failures.push(
        `${pkg}: ${lines.toFixed(1)}% lines (min ${threshold.lines}%), ${functions.toFixed(1)}% funcs (min ${threshold.functions}%)`,
      );
      const worst = own
        .map((file) => ({ path: file.path, missed: file.linesFound - file.linesHit }))
        .filter((file) => file.missed > 0)
        .sort((a, b) => b.missed - a.missed)
        .slice(0, 10);
      for (const file of worst) failures.push(`    ${String(file.missed).padStart(4)} uncovered lines  ${file.path}`);
    }
  }

  console.log(`Coverage: ${summary.join(' | ')}  (report: ${COVERAGE_DIR}/lcov.info)`);
  if (failures.length === 0) return 0;
  console.error(`Coverage below threshold (scripts/test.ts, COVERAGE_THRESHOLDS):\n${failures.join('\n')}`);
  return 1;
}

function parseLcov(text: string): FileCoverage[] {
  const files: FileCoverage[] = [];
  let current: FileCoverage | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('SF:')) {
      current = { path: line.slice(3).trim().replaceAll('\\', '/'), linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };
      files.push(current);
    } else if (current) {
      const [key, value] = line.split(':');
      const count = Number(value);
      if (key === 'LF') current.linesFound = count;
      else if (key === 'LH') current.linesHit = count;
      else if (key === 'FNF') current.functionsFound = count;
      else if (key === 'FNH') current.functionsHit = count;
    }
  }
  return files;
}

function sum(files: FileCoverage[], key: 'linesFound' | 'linesHit' | 'functionsFound' | 'functionsHit'): number {
  return files.reduce((total, file) => total + file[key], 0);
}

function percent(hit: number, found: number): number {
  return found === 0 ? 100 : (100 * hit) / found;
}
