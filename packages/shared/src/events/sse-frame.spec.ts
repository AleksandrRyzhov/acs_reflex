import { describe, expect, it } from 'bun:test';
import { parseSseFrameData, SSE_SUMMARY_MAX_LENGTH, truncateSummary } from './sse-frame';

describe('parseSseFrameData', () => {
  it('разбирает полный кадр', () => {
    const raw = JSON.stringify({
      ids: { personaId: 'p1', deviceId: 'd1' },
      actor: { id: 'u1', name: 'Петров' },
      summary: 'Изменён сотрудник Иванов Иван',
      replayed: true,
    });

    expect(parseSseFrameData(raw)).toEqual({
      ids: { personaId: 'p1', deviceId: 'd1' },
      actor: { id: 'u1', name: 'Петров' },
      summary: 'Изменён сотрудник Иванов Иван',
      replayed: true,
    });
  });

  it('не JSON, не объект или без ids — null', () => {
    expect(parseSseFrameData('{')).toBeNull();
    expect(parseSseFrameData('[]')).toBeNull();
    expect(parseSseFrameData('null')).toBeNull();
    expect(parseSseFrameData('{"personaId":"p1"}')).toBeNull();
  });

  it('поля не той формы отбрасываются, остальное остаётся', () => {
    const raw = JSON.stringify({
      ids: { personaId: 'p1', unknownField: 'x', deviceId: 42 },
      actor: { id: 'u1' },
      summary: 7,
      replayed: 'yes',
    });

    expect(parseSseFrameData(raw)).toEqual({ ids: { personaId: 'p1' } });
  });

  it('ход задачи переноса журнала (шаг 235): целый — остаётся, не той формы — отбрасывается', () => {
    const progress = { done: 1, total: 3, month: '2023-01' };
    expect(parseSseFrameData(JSON.stringify({ ids: {}, progress }))).toEqual({ ids: {}, progress });
    expect(parseSseFrameData(JSON.stringify({ ids: {}, progress: { done: '1', total: 3, month: '2023-01' } }))).toEqual({
      ids: {},
    });
  });
});

describe('truncateSummary', () => {
  it('короткую строку не трогает', () => {
    expect(truncateSummary('Создан сотрудник')).toBe('Создан сотрудник');
  });

  it('длинную режет до предела с многоточием', () => {
    const cut = truncateSummary('а'.repeat(SSE_SUMMARY_MAX_LENGTH + 50));

    expect(cut).toHaveLength(SSE_SUMMARY_MAX_LENGTH);
    expect(cut.endsWith('…')).toBe(true);
  });
});
