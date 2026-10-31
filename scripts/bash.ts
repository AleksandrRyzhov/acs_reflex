/**
 * Запуск shell-скрипта из deploy/ через `bun run` — одинаково на Windows и Linux.
 *
 *   bun scripts/bash.ts deploy/dev/deploy-board.sh <аргументы>
 *
 * На Windows `bash` в PATH — часто WSL (C:\Windows\System32\bash.exe): он не видит
 * Docker Desktop, ключи SSH и bun этого ПК. Поэтому — bash из Git for Windows:
 * рядом с git.exe или в стандартном каталоге.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

function gitBash(): string {
  const candidates: string[] = [];
  const git = Bun.which('git');
  // …\Git\cmd\git.exe или …\Git\bin\git.exe → …\Git\bin\bash.exe
  if (git) candidates.push(join(dirname(dirname(git)), 'bin', 'bash.exe'));
  candidates.push('C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe');
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error('Git Bash not found: install Git for Windows (https://git-scm.com/download/win)');
  return found;
}

const [script, ...args] = process.argv.slice(2);
if (!script) throw new Error('usage: bun scripts/bash.ts <script.sh> [args…]');

const bash = process.platform === 'win32' ? gitBash() : 'bash';
const child = Bun.spawn([bash, script, ...args], { stdio: ['inherit', 'inherit', 'inherit'] });
process.exit(await child.exited);
