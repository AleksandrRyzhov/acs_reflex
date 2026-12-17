import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitWorktreeManager } from './worktree-manager';

let base = '';
afterEach(async () => {
  if (base) await rm(base, { recursive: true, force: true });
  base = '';
});

async function git(cwd: string, args: string[]): Promise<string> {
  const executable = Bun.which('git');
  if (!executable) throw new Error('git is required for this test');
  const child = Bun.spawn([executable, '-C', cwd, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const code = await child.exited;
  if (code !== 0) throw new Error(stderr || `git exited ${code}`);
  return stdout.trim();
}

describe('GitWorktreeManager', () => {
  it('creates a separate linked worktree without switching the main checkout', async () => {
    base = await (await import('node:fs/promises')).mkdtemp(join(tmpdir(), 'acs-agent-worktree-'));
    const repository = join(base, 'acs_reflex');
    await mkdir(repository);
    await git(repository, ['init', '-b', 'main']);
    await git(repository, ['config', 'user.name', 'Harness Test']);
    await git(repository, ['config', 'user.email', 'harness-test@example.invalid']);
    await writeFile(join(repository, 'README.md'), 'test repository');
    await git(repository, ['add', 'README.md']);
    await git(repository, ['commit', '-m', 'initial']);
    const baseSha = await git(repository, ['rev-parse', 'HEAD']);

    const manager = new GitWorktreeManager();
    const result = await manager.create(repository, 'task-123', 'feat/harness-test', baseSha);

    expect(result.branch).toBe('feat/harness-test');
    expect(result.baseSha).toBe(baseSha);
    expect(result.path.startsWith(repository)).toBe(false);
    expect((await readFile(join(result.path, '.git'), 'utf8')).startsWith('gitdir:')).toBe(true);
    expect(await git(repository, ['branch', '--show-current'])).toBe('main');
    expect(await git(result.path, ['branch', '--show-current'])).toBe('feat/harness-test');
    expect(await manager.status(result.path)).toBe('');
    expect(await manager.diffCheck(result.path)).toEqual({ exitCode: 0, summary: 'diff check passed' });
  });

  it('rejects main branches and non-commit SHA input before creating a worktree', async () => {
    base = await (await import('node:fs/promises')).mkdtemp(join(tmpdir(), 'acs-agent-worktree-'));
    const repository = join(base, 'repo');
    await mkdir(repository);
    await git(repository, ['init', '-b', 'main']);
    const manager = new GitWorktreeManager();
    await expect(manager.create(repository, 'task-1', 'main', 'a'.repeat(40))).rejects.toThrow(/feature branch/);
    await expect(manager.create(repository, 'task-1', 'feat/invalid', 'not-a-sha')).rejects.toThrow(/full commit SHA/);
  });
});
