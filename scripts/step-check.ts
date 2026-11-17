/**
 * Проверка шага одной командой (docs/plan/AGENTS.md, «Проверить»): типы, русские строки вне словарей, ссылки в
 * документах, тесты. Печатает одну строку на проверку, а подробности — только у упавшей и коротко: вывод читает
 * агент, и каждая лишняя строка — его контекст. Полный вывод typecheck, docs, tests, load — в `.cache/step-check/<имя>.log`.
 *
 *   bun run step:check                    всё; тесты — полный прогон с порогом покрытия
 *   bun run step:check -- <пути…>         то же, но тесты — только эти файлы и каталоги (во время работы)
 *   bun run step:check -- --quick         без тестов (правки документов)
 *   bun run step:check -- --load          плюс замеры скорости (*.load.spec.ts)
 *
 * Выход 0 — всё зелёное; 1 — хотя бы одна проверка упала. Проверки не останавливаются на первой упавшей:
 * агент видит всё сразу и чинит за один заход.
 */
import { mkdir } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LOG_DIR = '.cache/step-check';
/** Сколько строк подробностей показывать у упавшей проверки. */
const DETAIL_LINES = 60;

/** Где русских строк быть не должно: тексты — только в словарях `shared/src/messages/` (CLAUDE.md, «Язык»). */
const CYRILLIC_ROOTS = ['packages/client/src', 'packages/server/src/modules/reports'];
const CYRILLIC = /\p{Script=Cyrillic}/u;

/** Строка, с которой Bun отмечает падение: тест, `beforeAll`/`afterAll` (`(fail) (unnamed)`), ошибка между тестами. */
const FAILURE_MARK = /^(\(fail\)|✗|# Unhandled error)/;
/** Заголовок файла в выводе `bun test`: `packages\…\x.spec.ts:`. */
const FILE_HEADER = /\.(spec|test)\.tsx?:$/;
/** Сколько строк до отметки показывать: Bun печатает текст ошибки и стек до строки `(fail)`. */
const FAILURE_CONTEXT = 14;

interface Outcome {
  readonly name: string;
  readonly ok: boolean;
  readonly seconds: number;
  /** Одна строка итога: цифры у зелёной, причина у красной. */
  readonly summary: string;
  /** Подробности упавшей проверки — уже отобранные строки. */
  readonly details: string[];
}

const argv = process.argv.slice(2).filter((arg) => arg !== '--');
const quick = argv.includes('--quick');
const load = argv.includes('--load');
const paths = argv.filter((arg) => !arg.startsWith('--'));

const outcomes: Outcome[] = [];
outcomes.push(await typecheck());
outcomes.push(await cyrillic());
outcomes.push(await docsLinks());
if (!quick) outcomes.push(await tests(paths));
if (load) outcomes.push(await loadTests());

for (const outcome of outcomes) {
  console.log(`${outcome.ok ? 'OK  ' : 'FAIL'} ${outcome.name.padEnd(10)} ${outcome.summary} (${outcome.seconds.toFixed(0)} s)`);
}
for (const outcome of outcomes.filter((item) => !item.ok)) {
  console.log(`\n--- ${outcome.name}: подробности ---`);
  console.log(outcome.details.join('\n'));
}
const failed = outcomes.filter((item) => !item.ok).map((item) => item.name);
console.log(failed.length === 0 ? '\nstep:check — всё зелёное' : `\nstep:check — упало: ${failed.join(', ')}`);
process.exit(failed.length === 0 ? 0 : 1);

async function typecheck(): Promise<Outcome> {
  const run = await capture('typecheck', ['run', 'typecheck']);
  const errors = run.lines.filter((line) => /error TS\d+/.test(line));
  return {
    name: 'typecheck',
    ok: run.code === 0,
    seconds: run.seconds,
    summary: run.code === 0 ? 'ошибок нет' : `ошибок: ${errors.length || '?'}`,
    details: errors.length > 0 ? head(errors) : tail(run.lines),
  };
}

async function cyrillic(): Promise<Outcome> {
  const started = performance.now();
  const hits: string[] = [];
  for (const root of CYRILLIC_ROOTS) {
    for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: `${ROOT}/${root}`, absolute: true })) {
      if (/\.spec\.tsx?$/.test(file)) continue;
      const source = await Bun.file(file).text();
      if (!CYRILLIC.test(source)) continue;
      const lines = source.split('\n');
      withoutComments(lines).forEach((code, index) => {
        if (CYRILLIC.test(code)) {
          hits.push(`${relative(ROOT, file).replaceAll('\\', '/')}:${index + 1}: ${lines[index]!.trim().slice(0, 140)}`);
        }
      });
    }
  }
  return {
    name: 'cyrillic',
    ok: hits.length === 0,
    seconds: (performance.now() - started) / 1000,
    summary: hits.length === 0 ? 'русских строк вне словарей нет' : `русских строк вне словарей: ${hits.length}`,
    details: head(hits),
  };
}

/**
 * Строки файла без комментариев: блочные (в том числе многострочные и JSX `{/* … *\/}`) и хвост после `//`.
 * Прежняя проверка (`grep` по началу строки) принимала за нарушение вторую строку многострочного комментария и
 * комментарий после кода. Строковые литералы остаются: русская строка в коде — то, что ищем. Кавычки `'` и `"`
 * закрываются концом строки, обратная — живёт между строками; регулярные выражения не разбираются.
 */
function withoutComments(lines: string[]): string[] {
  let inBlock = false;
  let inTemplate = false;
  return lines.map((line) => {
    let code = '';
    let quote: string | null = inTemplate ? '`' : null;
    for (let i = 0; i < line.length; i++) {
      const char = line[i]!;
      const next = line[i + 1];
      if (inBlock) {
        if (char === '*' && next === '/') {
          inBlock = false;
          i++;
        }
        continue;
      }
      if (quote !== null) {
        code += char;
        if (char === '\\') {
          code += next ?? '';
          i++;
        } else if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === '/' && next === '*') {
        inBlock = true;
        i++;
        continue;
      }
      if (char === '/' && next === '/') break;
      if (char === "'" || char === '"' || char === '`') quote = char;
      code += char;
    }
    inTemplate = quote === '`';
    return code;
  });
}

async function docsLinks(): Promise<Outcome> {
  const run = await capture('docs', ['scripts/check-doc-links.ts']);
  return {
    name: 'docs',
    ok: run.code === 0,
    seconds: run.seconds,
    summary: run.code === 0 ? 'битых ссылок нет' : 'битые ссылки',
    details: head(run.lines.filter((line) => line.trim() !== '')),
  };
}

async function tests(only: string[]): Promise<Outcome> {
  const run = await capture('tests', ['scripts/test.ts', ...only]);
  const scope = only.length === 0 ? 'полный прогон' : `только: ${only.join(' ')}`;
  return { name: 'tests', ok: run.code === 0, seconds: run.seconds, ...testReport(run, scope) };
}

async function loadTests(): Promise<Outcome> {
  const run = await capture('load', ['scripts/test.ts', '--load']);
  return { name: 'load', ok: run.code === 0, seconds: run.seconds, ...testReport(run, 'замеры') };
}

/** Итог `bun test`: счётчики и покрытие — в строку; у красного — каждое падение с файлом и текстом ошибки. */
function testReport(run: Captured, scope: string): Pick<Outcome, 'summary' | 'details'> {
  const pick = (pattern: RegExp): string | undefined => run.lines.find((line) => pattern.test(line))?.trim();
  const counts = [pick(/^\s*\d+ pass$/), pick(/^\s*\d+ fail$/), pick(/^\s*\d+ skip$/)].filter(Boolean).join(', ');
  const coverage = pick(/^Coverage: /)?.replace(/\s+\(report:.*$/, '');
  const summary = [scope, counts || 'счётчиков нет — тесты не запустились', coverage].filter(Boolean).join(' · ');
  if (run.code === 0) return { summary, details: [] };

  const failures = failureBlocks(run.lines);
  const belowThreshold = run.lines.filter((line) => /Coverage below threshold|uncovered lines|\(min \d/.test(line));
  const details = [
    ...(failures.length > 0 ? ['Падения (файл, ошибка, тест):', ...head(failures, 150), ''] : []),
    ...(belowThreshold.length > 0 ? [...head(belowThreshold, 20), ''] : []),
    'Конец вывода:',
    ...tail(run.lines, failures.length > 0 || belowThreshold.length > 0 ? 12 : DETAIL_LINES),
  ];
  return { summary, details };
}

/**
 * Куски вывода вокруг каждого падения: заголовок файла, текст ошибки, строка `(fail)`. Без этого при падении в
 * подготовке файла (строки `(fail)` нет) или при длинном выводе агент видел только хвост с итоговыми счётчиками
 * и перезапускал прогон, чтобы узнать, что упало.
 */
function failureBlocks(lines: string[]): string[] {
  const out: string[] = [];
  let header = -1;
  let shownUntil = -1;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (FILE_HEADER.test(trimmed)) header = index;
    if (!FAILURE_MARK.test(trimmed)) return;
    // От заголовка файла (или последнего показанного падения), но не дальше FAILURE_CONTEXT строк назад.
    const from = Math.max(header, shownUntil + 1, index - FAILURE_CONTEXT);
    if (header >= 0 && from > header) out.push(`[${lines[header]!.trim()}]`);
    out.push(...lines.slice(from, index + 1).filter((item) => item.trim() !== ''), '');
    shownUntil = index;
  });
  return out;
}

interface Captured {
  readonly code: number;
  readonly seconds: number;
  readonly lines: string[];
}

/** Запуск `bun <args>` из корня; stdout и stderr — в память и в `.cache/step-check/<name>.log`. */
async function capture(name: string, args: string[]): Promise<Captured> {
  const started = performance.now();
  const child = Bun.spawn([process.execPath, ...args], { cwd: ROOT, env: process.env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  // Управляющие последовательности цвета — мусор для чтения и для разбора строк.
  // stderr первым: в нём вывод bun test, а служебные строки scripts/test.ts (stdout) не должны попадать в контекст
  // падения.
  const text = `${err}\n${out}`.replace(/\u001b\[[0-9;]*m/g, '').replaceAll('\r', '');
  await mkdir(`${ROOT}/${LOG_DIR}`, { recursive: true });
  await Bun.write(`${ROOT}/${LOG_DIR}/${name}.log`, text);
  return { code, seconds: (performance.now() - started) / 1000, lines: text.split('\n') };
}

function head(lines: string[], limit = DETAIL_LINES): string[] {
  return lines.length <= limit ? lines : [...lines.slice(0, limit), `… и ещё ${lines.length - limit}`];
}

function tail(lines: string[], limit = DETAIL_LINES): string[] {
  const meaningful = lines.filter((line) => line.trim() !== '');
  return meaningful.length <= limit ? meaningful : [`… ${meaningful.length - limit} строк выше`, ...meaningful.slice(-limit)];
}
