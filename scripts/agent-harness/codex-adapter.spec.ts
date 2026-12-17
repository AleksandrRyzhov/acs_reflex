import { describe, expect, it } from 'bun:test';
import { buildCodexArgs } from './codex-adapter';

describe('Codex adapter sandbox policy', () => {
  it('uses read-only sandbox for independent roles', () => {
    for (const role of ['explorer', 'architect', 'planner', 'reviewer', 'qa_verifier', 'acceptance'] as const) {
      const args = buildCodexArgs('/worktree', '/state/result.md', role);
      expect(args).toContain('read-only');
      expect(args).toContain('--ignore-user-config');
      expect(args).toContain('--ask-for-approval');
      expect(args).toContain('never');
      expect(args).not.toContain('danger-full-access');
      expect(args).not.toContain('--yolo');
      expect(args).not.toContain('--trust');
    }
  });

  it('grants workspace-write only to implementation roles', () => {
    for (const role of ['test_engineer', 'implementation', 'integration'] as const) {
      const args = buildCodexArgs('/worktree', '/state/result.md', role);
      expect(args).toContain('workspace-write');
      expect(args).not.toContain('danger-full-access');
    }
  });

  it('uses ephemeral JSON mode and an explicit output artifact', () => {
    const args = buildCodexArgs('/tmp/worktree', '/tmp/state/result.md', 'reviewer');
    expect(args).toEqual([
      'exec',
      '--cd', '/tmp/worktree',
      '--sandbox', 'read-only',
      '--ask-for-approval', 'never',
      '--ignore-user-config',
      '-c', 'sandbox_workspace_write.network_access=false',
      '--ephemeral',
      '--json',
      '--output-last-message', '/tmp/state/result.md',
      '-',
    ]);
  });
});
