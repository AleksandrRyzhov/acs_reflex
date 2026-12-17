import { describe, expect, it } from 'bun:test';
import { parseStageResult } from './orchestrator';

describe('FeatureOrchestrator stage result protocol', () => {
  it('accepts only explicit COMPLETE marker on the first line', () => {
    expect(parseStageResult('RESULT: COMPLETE\nSummary: implemented')).toEqual({ status: 'COMPLETE' });
    expect(parseStageResult('Implementation complete\nRESULT: COMPLETE')).toBeNull();
  });

  it('parses BLOCKED and a valid restart stage', () => {
    expect(parseStageResult('RESULT: BLOCKED\nERROR_CODE: REVIEW_BLOCKED\nRESTART_FROM: implementation'))
      .toEqual({ status: 'BLOCKED', restartFrom: 'implementation' });
  });

  it('ignores invalid restart stage and distinguishes human input', () => {
    expect(parseStageResult('RESULT: BLOCKED\nRESTART_FROM: main')).toEqual({ status: 'BLOCKED' });
    expect(parseStageResult('RESULT: NEEDS_INPUT\nQuestion: clarify policy')).toEqual({ status: 'NEEDS_INPUT' });
    expect(parseStageResult('')).toBeNull();
  });
});
