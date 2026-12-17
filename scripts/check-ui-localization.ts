/**
 * Запрещает русские пользовательские строки в исходниках клиента.
 * AST исключает комментарии, но проверяет строковые литералы, шаблоны и текст JSX.
 * Словари в packages/shared/src/messages/ui находятся вне области проверки.
 *
 *   bun scripts/check-ui-localization.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_ROOT = join(ROOT, 'packages/client/src');
const CYRILLIC = /\p{Script=Cyrillic}/u;

export interface UiTextViolation {
  readonly line: number;
  readonly text: string;
}

export function findUiTextViolations(fileName: string, sourceText: string): UiTextViolation[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, kind);
  const violations: UiTextViolation[] = [];

  function inspect(node: ts.Node): void {
    if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node) ||
        ts.isJsxText(node)) &&
      CYRILLIC.test(node.text)
    ) {
      violations.push({
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        text: node.text.trim().replace(/\s+/g, ' ').slice(0, 160),
      });
    }
    ts.forEachChild(node, inspect);
  }

  inspect(source);
  return violations;
}

function walk(dir: string, files: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'generated') continue;
      walk(path, files);
    } else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) {
      files.push(path);
    }
  }
}

export function checkUiLocalization(root = SOURCE_ROOT): string[] {
  const files: string[] = [];
  walk(root, files);
  const violations: string[] = [];
  for (const file of files) {
    for (const item of findUiTextViolations(file, readFileSync(file, 'utf8'))) {
      const path = relative(ROOT, file).split(String.fromCharCode(92)).join('/');
      violations.push(
        `${path}:${item.line}: Russian UI text outside shared/src/messages/ui: ${item.text}`,
      );
    }
  }
  return violations;
}

if (import.meta.main) {
  const violations = checkUiLocalization();
  if (violations.length > 0) {
    console.error(violations.join(String.fromCharCode(10)));
    process.exit(1);
  }
  console.log('UI localization check passed: no Cyrillic text literals outside shared UI dictionaries.');
}
