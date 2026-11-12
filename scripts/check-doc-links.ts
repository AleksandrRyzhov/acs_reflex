/**
 * Проверка ссылок в документации: файл, на который ведёт ссылка, существует, а якорь совпадает с заголовком.
 *
 * Проходит все `*.md` репозитория (кроме `node_modules`, `docs/plan/archive/` и каталогов сборки) и все
 * относительные ссылки `](путь)`, `](путь#якорь)`, `](#якорь)`. Плюс ссылки на `docs/…md#якорь` в `.ts`/`.tsx`
 * (они пишутся в комментариях). Якорь сравнивается с заголовками по правилам GitHub: нижний регистр; убрать всё,
 * кроме букв любого алфавита, цифр, пробела, `-` и `_`; пробел → `-`; повтор заголовка → `-1`, `-2`.
 *
 *   bun run docs:check
 *
 * Выход 0 — битых ссылок нет; 1 — список «файл:строка → что не найдено».
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Каталоги, которые не обходятся: зависимости, сборка, данные, локальные артефакты. */
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-release',
  'build',
  'generated',
  'coverage',
  'data',
  'photos',
  'logs',
  '.cache',
  '.ui-check',
]);
/** История этапов: старые ссылки в ней не поддерживаются. */
const SKIP_PATHS = ['docs/plan/archive'];

/** Ссылка в Markdown: `](цель)` или `](цель "заголовок")`. */
const MD_LINK = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
/** Ссылка на документ с якорем в коде: `docs/<путь>.md#<якорь>`, допускается `../` впереди. */
const CODE_DOC_LINK = /((?:\.\.\/)*docs\/[\w./-]+\.md)#([\p{L}\p{M}\p{N}_%-]+)/gu;
/** Схема URL (`https:`, `mailto:`) — внешняя ссылка, не проверяется. */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HTML_ANCHOR = /<a\s+(?:id|name)="([^"]+)"/g;

interface Broken {
  file: string;
  line: number;
  problem: string;
}

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function rel(path: string): string {
  return toPosix(relative(ROOT, path));
}

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || SKIP_PATHS.includes(rel(path))) continue;
      walk(path, out);
    } else if (entry.isFile()) {
      out.push(path);
    }
  }
}

/** Строки документа с пометкой, внутри ли они блока кода ```…```. */
function markdownLines(text: string): { text: string; inCode: boolean }[] {
  const result: { text: string; inCode: boolean }[] = [];
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const match = FENCE.exec(line);
    if (fence === null && match?.[1]) {
      fence = match[1];
      result.push({ text: line, inCode: true });
    } else if (fence !== null) {
      const closes = match?.[1] && match[1][0] === fence[0] && match[1].length >= fence.length;
      result.push({ text: line, inCode: true });
      if (closes) fence = null;
    } else {
      result.push({ text: line, inCode: false });
    }
  }
  return result;
}

/** Якорь заголовка по правилам GitHub (github-slugger). */
function githubSlug(heading: string): string {
  const text = heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // ссылка и картинка → их текст
    .replace(/<[^>]+>/g, ''); // HTML-теги
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
}

const anchorCache = new Map<string, Set<string>>();

/** Все якоря документа: заголовки (с номерами повторов) и `<a id="…">`. */
function anchorsOf(file: string): Set<string> {
  const cached = anchorCache.get(file);
  if (cached) return cached;
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of markdownLines(readFileSync(file, 'utf8'))) {
    if (line.inCode) continue;
    for (const match of line.text.matchAll(HTML_ANCHOR)) if (match[1]) anchors.add(match[1]);
    const heading = HEADING.exec(line.text);
    if (!heading?.[2]) continue;
    const slug = githubSlug(heading[2]);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Проверяет цель ссылки; возвращает текст ошибки или `null`. */
function checkTarget(fromFile: string, baseDir: string, target: string): string | null {
  const hashAt = target.indexOf('#');
  const pathPart = decode(hashAt === -1 ? target : target.slice(0, hashAt));
  const anchor = hashAt === -1 ? null : decode(target.slice(hashAt + 1));
  let file = fromFile;
  if (pathPart !== '') {
    file = pathPart.startsWith('/') ? join(ROOT, pathPart) : resolve(baseDir, pathPart);
    if (!existsSync(file)) return `missing file: ${pathPart}`;
  }
  if (anchor === null || anchor === '') return null;
  if (!file.endsWith('.md') || !statSync(file).isFile()) return null; // #L42 в коде, каталог — не проверяются
  if (!anchorsOf(file).has(anchor)) return `missing anchor: ${pathPart === '' ? '' : rel(file)}#${anchor}`;
  return null;
}

function checkMarkdown(file: string, broken: Broken[]): number {
  let links = 0;
  markdownLines(readFileSync(file, 'utf8')).forEach((line, index) => {
    if (line.inCode) return;
    const withoutCode = line.text.replace(/`[^`]*`/g, '``');
    for (const match of withoutCode.matchAll(MD_LINK)) {
      const target = match[1];
      if (!target || URL_SCHEME.test(target) || target.startsWith('//')) continue;
      links += 1;
      const problem = checkTarget(file, dirname(file), target);
      if (problem) broken.push({ file: rel(file), line: index + 1, problem });
    }
  });
  return links;
}

function checkCode(file: string, broken: Broken[]): number {
  let links = 0;
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, index) => {
      for (const match of line.matchAll(CODE_DOC_LINK)) {
        const [, path, anchor] = match;
        if (!path || !anchor) continue;
        links += 1;
        const baseDir = path.startsWith('../') ? dirname(file) : ROOT;
        const problem = checkTarget(file, baseDir, `${path}#${anchor}`);
        if (problem) broken.push({ file: rel(file), line: index + 1, problem });
      }
    });
  return links;
}

if (import.meta.main) {
  const files: string[] = [];
  walk(ROOT, files);
  const broken: Broken[] = [];
  let links = 0;
  let checked = 0;
  for (const file of files) {
    if (file.endsWith('.md')) {
      links += checkMarkdown(file, broken);
      checked += 1;
    } else if (/\.tsx?$/.test(file)) {
      links += checkCode(file, broken);
    }
  }
  for (const item of broken) console.log(`${item.file}:${item.line} → ${item.problem}`);
  console.log(`docs:check: ${checked} md files, ${links} links, ${broken.length} broken`);
  process.exit(broken.length === 0 ? 0 : 1);
}
