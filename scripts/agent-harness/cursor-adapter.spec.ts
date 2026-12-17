import { describe, expect, it } from 'bun:test';
import { buildCursorAgentArgs, buildOrchestratorLaunchArgs, cursorSandboxAvailable, parseCursorCliOutput } from './cursor-adapter';
import { HARNESS_MODEL_CONFIG } from './model-config';

describe('Cursor adapter', () => {
  it('uses catalog model ids and does not pass force or yolo', () => {
    const args = buildCursorAgentArgs(HARNESS_MODEL_CONFIG.subagents.model);
    expect(HARNESS_MODEL_CONFIG.orchestrator.model).toBe('grok-4.7-medium');
    expect(HARNESS_MODEL_CONFIG.subagents.model).toBe('auto');
    expect(args).toContain('--model');
    expect(args).toContain('auto');
    expect(args).toContain('--mode');
    expect(args).toContain('ask');
    expect(cursorSandboxAvailable('linux')).toBe(true);
    expect(cursorSandboxAvailable('win32')).toBe(false);
    expect(buildCursorAgentArgs('auto', 'linux')).toContain('--sandbox');
    expect(buildCursorAgentArgs('auto', 'win32')).not.toContain('--sandbox');
    expect(args).not.toContain('--force');
    expect(args).not.toContain('--yolo');
    expect(args).not.toContain('--always-approve');
    expect(buildOrchestratorLaunchArgs()).toContain('grok-4.7-medium');
    expect(buildOrchestratorLaunchArgs()).toContain('--model');
    expect(() => buildCursorAgentArgs('xai/grok-4.7')).toThrow(/catalog/);
  });

  it('records a model only when the CLI JSON reports one', () => {
    expect(parseCursorCliOutput('{"result":"RESULT: COMPLETE\\n","model":"grok-4.7-medium"}')).toEqual({
      message: 'RESULT: COMPLETE\n',
      actualModel: 'grok-4.7-medium',
    });
    expect(parseCursorCliOutput('RESULT: COMPLETE\ndone').actualModel).toBeNull();
    expect(parseCursorCliOutput('{"type":"result","subtype":"success","is_error":false,"result":"RESULT: COMPLETE"}')).toEqual({
      message: 'RESULT: COMPLETE',
      actualModel: null,
    });
  });
});
