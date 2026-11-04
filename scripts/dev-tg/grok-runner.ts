/**
 * Команда Grok и допуск клона (ADR-0047, п. 4).
 * `--force` и `--yolo` не добавляются: разрешения берёт cli.json клона.
 * Модель — только фиксированный ASCII: через `cmd.exe` символ оболочки стал бы аргументом.
 */

/** Модель в argv. Пустая — флага нет. Иначе отказ, процесс не запускаем. */
export const MODEL_PATTERN = /^[a-z0-9.-]+$/;

export type CloneGate = 'ok' | 'dirty' | 'behind' | 'diverged' | 'unavailable';

/** `--model` только если он есть в заявке. null — модель с символами оболочки, запускать нельзя. */
export function agentLaunchArgs(model: string | null): string[] | null {
  if (model && !MODEL_PATTERN.test(model)) return null;
  const args = ['--print', '--output-format', 'stream-json'];
  if (model) args.push('--model', model);
  return args;
}

/** Чистое дерево и HEAD == main. Иначе заявку не запускаем. */
export async function cloneGate(dir: string): Promise<CloneGate> {
  const status = await gitText(dir, ['status', '--porcelain', '-uall']);
  if (status === null) return 'unavailable';
  if (status !== '') return 'dirty';
  const head = await gitText(dir, ['rev-parse', 'HEAD']);
  const main = await gitText(dir, ['rev-parse', 'main']);
  if (head === null || main === null) return 'unavailable';
  if (head === main) return 'ok';
  const behind = await gitText(dir, ['rev-list', '--count', `${head}..${main}`]);
  const ahead = await gitText(dir, ['rev-list', '--count', `${main}..${head}`]);
  if (behind === null || ahead === null) return 'unavailable';
  if (Number(behind) > 0 && Number(ahead) === 0) return 'behind';
  return 'diverged';
}

async function gitText(cwd: string, args: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(['git', ...args], {
      cwd,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, , code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) return null;
    return out.trim();
  } catch {
    return null;
  }
}
