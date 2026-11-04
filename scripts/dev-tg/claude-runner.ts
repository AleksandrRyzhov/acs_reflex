/**
 * Команда Claude (ADR-0047, п. 4).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { withRuntime } from './runner';

const BINARY = [
  'resources/native-binary/claude.exe',
  'resources/native-binary/claude',
  'bin/claude.exe',
  'bin/claude',
  'claude.exe',
  'claude',
];

/** Аргументы без приглашения: текст задачи уходит в stdin. */
export function claudeLaunchArgs(systemPrompt: string, resume: string | null): string[] {
  const args = [
    '--print',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'auto',
    '--append-system-prompt',
    systemPrompt,
  ];
  if (resume) args.push('--resume', resume);
  return args;
}

export function claudeCommand(bin: string, systemPrompt: string, resume: string | null): string[] | null {
  return withRuntime(bin, claudeLaunchArgs(systemPrompt, resume));
}

export function readConductorPrompt(path: string): string {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim();
}

/** Самый новый каталог `anthropic.claude-code-*`, в котором лежит бинарник. */
export function findClaudeBin(home: string): string | null {
  const roots = [
    join(home, '.vscode', 'extensions'),
    join(home, '.vscode-insiders', 'extensions'),
    join(home, '.cursor', 'extensions'),
  ];
  let best: { mtime: number; name: string; bin: string } | null = null;
  for (const root of roots) {
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.startsWith('anthropic.claude-code-')) continue;
      const dir = join(root, name);
      const bin = binaryIn(dir);
      if (!bin) continue;
      let mtime = 0;
      try {
        mtime = statSync(dir).mtimeMs;
      } catch {
        continue;
      }
      if (!best || mtime > best.mtime || (mtime === best.mtime && name > best.name)) {
        best = { mtime, name, bin };
      }
    }
  }
  return best?.bin ?? null;
}

function binaryIn(dir: string): string | null {
  for (const rel of BINARY) {
    const full = join(dir, rel);
    if (existsSync(full)) return full;
  }
  return null;
}
