import { describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { TaskStore } from './task-store';

describe('cursor-v1 workflow contract', () => {
  it('creates the human-gated stage graph and refuses a second active task', () => {
    const db = new Database(':memory:');
    const store = new TaskStore(db);
    try {
      const task = store.create({
        request: 'Add a pure sum helper',
        branch: 'feat/sum-helper',
        workflow: 'cursor-v1',
      });
      expect(task.workflow).toBe('cursor-v1');
      expect(store.stages(task.id).map((stage) => stage.key)).toEqual([
        'discovery',
        'grill',
        'domain_modeling',
        'specification',
        'spec_approval',
        'planning',
        'test_design',
        'red_verification',
        'implementation',
        'green_verification',
        'refactor',
        'integration',
        'review',
        'security_review',
        'qa',
        'acceptance',
      ]);
      expect(store.stages(task.id).find((stage) => stage.key === 'spec_approval')?.role).toBe('human');
      expect(store.stages(task.id).find((stage) => stage.key === 'acceptance')?.role).toBe('human');
      expect(() => store.create({
        request: 'Another feature',
        branch: 'feat/other',
        workflow: 'cursor-v1',
      })).toThrow(/one active task/);
    } finally {
      db.close();
    }
  });
});
