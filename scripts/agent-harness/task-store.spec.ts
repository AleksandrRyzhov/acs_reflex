import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { TaskStore, STAGES } from './task-store';

function setup() {
  const db = new Database(':memory:');
  return { db, store: new TaskStore(db) };
}

describe('Agent Harness durable task state', () => {
  it('executes the lifecycle in dependency order and accepts only after acceptance stage', () => {
    const { db, store } = setup();
    try {
      const task = store.create({ request: 'Implement feature: door schedule', branch: 'feat/door-schedule' });
      expect(task.status).toBe('queued');
      expect(store.stages(task.id).map((stage) => stage.key)).toEqual([...STAGES]);

      for (const key of STAGES) {
        const claim = store.claimNext(task.id, 'worker-1');
        expect(claim?.stage.key).toBe(key);
        store.completeStage(task.id, claim!.stage.id, 'worker-1', { exitCode: 0 });
      }

      expect(store.get(task.id)?.status).toBe('queued');
      expect(store.claimNext(task.id, 'worker-1')).toBeNull();
      expect(store.get(task.id)?.status).toBe('accepted');
      expect(store.events(task.id).some((event) => event.type === 'task.accepted')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('uses an exclusive lease and recovers a running stage after worker expiry', () => {
    const { db, store } = setup();
    try {
      const start = new Date('2026-01-01T00:00:00.000Z');
      const task = store.create({ request: 'Recover after restart', branch: 'feat/recovery' }, 'operator', start);
      const first = store.claimNext(task.id, 'worker-a', 1_000, start)!;
      expect(store.claimNext(task.id, 'worker-b', 1_000, new Date(start.getTime() + 500))).toBeNull();

      const second = store.claimNext(task.id, 'worker-b', 1_000, new Date(start.getTime() + 1_001))!;
      expect(second.stage.id).toBe(first.stage.id);
      expect(second.stage.attempts).toBe(2);
      expect(store.events(task.id).some((event) => event.type === 'task.leaseExpired')).toBe(true);
      expect(() => store.completeStage(task.id, first.stage.id, 'worker-a', { exitCode: 0 })).toThrow(/lease/);
    } finally {
      db.close();
    }
  });

  it('bounds repairs and fails after the same error is reproduced twice', () => {
    const { db, store } = setup();
    try {
      const task = store.create({ request: 'Fail safely', branch: 'feat/fail-safely', maxRepairAttempts: 3 });
      const first = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, first.stage.id, 'worker', { exitCode: 1, errorCode: 'E_TYPECHECK' });
      expect(store.get(task.id)?.status).toBe('blocked');

      store.startRepair(task.id, 'operator');
      const retry = store.claimNext(task.id, 'worker')!;
      expect(retry.stage.key).toBe('discovery');
      store.completeStage(task.id, retry.stage.id, 'worker', { exitCode: 1, errorCode: 'E_TYPECHECK' });

      expect(store.get(task.id)?.status).toBe('failed');
      expect(() => store.startRepair(task.id, 'operator')).toThrow(/not available|repair attempt|repeated failure/);
    } finally {
      db.close();
    }
  });

  it('restarts implementation and downstream stages when review blocks a change', () => {
    const { db, store } = setup();
    try {
      const task = store.create({ request: 'Repair review findings', branch: 'feat/review-repair' });
      let claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 0 });
      claim = store.claimNext(task.id, 'worker')!;
      expect(claim.stage.key).toBe('review');
      store.completeStage(task.id, claim.stage.id, 'worker', { exitCode: 1, errorCode: 'REVIEW_BLOCKED' });
      store.startRepair(task.id, 'orchestrator', 'implementation');

      const stages = store.stages(task.id);
      expect(stages.find((stage) => stage.key === 'discovery')?.status).toBe('passed');
      expect(stages.find((stage) => stage.key === 'implementation')?.status).toBe('pending');
      expect(stages.find((stage) => stage.key === 'review')?.status).toBe('pending');
      expect(store.get(task.id)?.currentStage).toBe('implementation');
    } finally {
      db.close();
    }
  });

  it('records artifact metadata without storing raw artifact contents', () => {
    const { db, store } = setup();
    try {
      const task = store.create({ request: 'Persist stage evidence', branch: 'feat/stage-evidence' });
      const stage = store.stages(task.id)[0]!;
      const artifact = store.recordArtifact(task.id, stage.id, 'discovery', 'tasks/task-1/discovery.md', 'a'.repeat(64));
      expect(artifact).toMatchObject({
        taskId: task.id,
        stageId: stage.id,
        kind: 'discovery',
        relativePath: 'tasks/task-1/discovery.md',
        sha256: 'a'.repeat(64),
      });
      expect(store.artifacts(task.id)).toHaveLength(1);
      expect(() => store.recordArtifact(task.id, stage.id, 'bad', '../outside.md', 'a'.repeat(64))).toThrow(/safe relative path/);
    } finally {
      db.close();
    }
  });

  it('attaches one absolute worktree path to a queued task', () => {
    const { db, store } = setup();
    try {
      const task = store.create({ request: 'Prepare isolated worktree', branch: 'feat/worktree-attach' });
      store.attachWorktree(task.id, '/tmp/acs-agent-worktree');
      expect(store.get(task.id)?.worktreePath).toBe('/tmp/acs-agent-worktree');
      expect(store.events(task.id).some((event) => event.type === 'task.worktreeAttached')).toBe(true);
      expect(() => store.attachWorktree(task.id, '/tmp/another-worktree')).toThrow(/cannot accept/);
    } finally {
      db.close();
    }
  });

  it('keeps the event log append-only and rejects main as a task branch', () => {
    const { db, store } = setup();
    try {
      expect(() => store.create({ request: 'Unsafe branch', branch: 'main' })).toThrow(/non-main/);
      const task = store.create({ request: 'Audit events', branch: 'feat/audit-events' });
      const event = store.events(task.id)[0]!;
      expect(() => db.query('UPDATE harness_events SET actor = ? WHERE id = ?').run('changed', event.id)).toThrow(/append-only/);
      expect(() => db.query('DELETE FROM harness_events WHERE id = ?').run(event.id)).toThrow(/append-only/);
    } finally {
      db.close();
    }
  });
});
