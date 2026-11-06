import { describe, expect, it } from 'bun:test';
import type { IncomingCallView } from '@reflex/shared';
import {
  ANSWERED_ELSEWHERE_MS,
  MISSED_MS,
  markTaken,
  nextExpiry,
  pruneDock,
  reconcileDock,
  visibleCards,
  type DockState,
} from './call-dock';

const ME = 'me';
const NONE: ReadonlySet<string> = new Set();
const EMPTY: DockState = new Map();

function view(callId: string, patch: Partial<IncomingCallView> = {}): IncomingCallView {
  return {
    callId,
    device: { id: 'd1', name: 'Вход в цех', placement: null },
    number: { number: '5', name: 'Начальник', canOpenDoor: true },
    state: 'ringing',
    ringingSeconds: 0,
    answeredBy: null,
    recipientCount: 2,
    ...patch,
  };
}

const other = { id: 'u2', name: 'Иванова И. И.' };

describe('reconcileDock — карточки дока звонков', () => {
  it('звонит — карточка; начало звонка — по ringingSeconds сервера и не сдвигается следующими ответами', () => {
    const first = reconcileDock(EMPTY, [view('a', { ringingSeconds: 12 })], ME, NONE, 100_000);
    expect(first.get('a')).toMatchObject({ kind: 'ringing', since: 88_000 });
    const second = reconcileDock(first, [view('a', { ringingSeconds: 15 })], ME, NONE, 103_500);
    expect(second.get('a')?.since).toBe(88_000);
  });

  it('ответил другой — «Ответил(а)» на 3 с, следующий кадр SSE таймер не продлевает', () => {
    const ringing = reconcileDock(EMPTY, [view('a')], ME, NONE, 0);
    const taken = reconcileDock(ringing, [view('a', { state: 'talking', answeredBy: other })], ME, NONE, 1_000);
    expect(taken.get('a')).toMatchObject({ kind: 'taken', name: other.name, until: 1_000 + ANSWERED_ELSEWHERE_MS });
    const again = reconcileDock(taken, [view('a', { state: 'talking', answeredBy: other })], ME, NONE, 2_000);
    expect(again.get('a')).toMatchObject({ until: 1_000 + ANSWERED_ELSEWHERE_MS });
    expect(visibleCards(again, 2_000)).toHaveLength(1);
    expect(visibleCards(again, 1_000 + ANSWERED_ELSEWHERE_MS)).toHaveLength(0);
  });

  it('пропал без ответа — «Пропущенный вызов» на 5 с, потом убирается', () => {
    const ringing = reconcileDock(EMPTY, [view('a')], ME, NONE, 0);
    const missed = reconcileDock(ringing, [], ME, NONE, 1_000);
    expect(missed.get('a')).toMatchObject({ kind: 'missed', until: 1_000 + MISSED_MS });
    expect(nextExpiry(missed, 1_000)).toBe(1_000 + MISSED_MS);
    expect(pruneDock(missed, 1_000 + MISSED_MS).size).toBe(0);
    expect(pruneDock(missed, 2_000)).toBe(missed);
  });

  it('отклонил я — исчезает молча, без «Пропущенного»', () => {
    const ringing = reconcileDock(EMPTY, [view('a')], ME, NONE, 0);
    const declined = new Set(['a']);
    expect(reconcileDock(ringing, [view('a')], ME, declined, 500).size).toBe(0);
    expect(reconcileDock(ringing, [], ME, declined, 500).size).toBe(0);
  });

  it('ответил я (здесь или в другой вкладке) — не карточка; конец разговора — ничего', () => {
    const ringing = reconcileDock(EMPTY, [view('a')], ME, NONE, 0);
    const mine = reconcileDock(ringing, [view('a', { state: 'answering', answeredBy: { id: ME, name: 'Я' } })], ME, NONE, 1_000);
    expect(mine.get('a')?.kind).toBe('mine');
    expect(visibleCards(mine, 1_000)).toEqual([]);
    expect(reconcileDock(mine, [], ME, NONE, 2_000).size).toBe(0);
  });

  it('409 на мой ответ раньше SSE — «Ответил(а)» сразу; погасла, а вызов снова звонит — снова звонок', () => {
    const ringing = reconcileDock(EMPTY, [view('a')], ME, NONE, 0);
    const taken = markTaken(ringing, 'a', other.name, 1_000);
    expect(taken.get('a')).toMatchObject({ kind: 'taken', name: other.name });
    expect(reconcileDock(taken, [view('a')], ME, NONE, 2_000).get('a')?.kind).toBe('taken');
    expect(reconcileDock(taken, [view('a')], ME, NONE, 1_000 + ANSWERED_ELSEWHERE_MS).get('a')?.kind).toBe('ringing');
    expect(markTaken(EMPTY, 'a', other.name, 0)).toBe(EMPTY);
  });

  it('погасшая «Ответил(а)» исчезнувшего вызова убирается, непогасшая доживает', () => {
    const taken = reconcileDock(EMPTY, [view('a', { answeredBy: other, state: 'talking' })], ME, NONE, 0);
    expect(reconcileDock(taken, [], ME, NONE, 1_000).get('a')?.kind).toBe('taken');
    expect(reconcileDock(taken, [], ME, NONE, ANSWERED_ELSEWHERE_MS).size).toBe(0);
    expect(nextExpiry(taken, ANSWERED_ELSEWHERE_MS)).toBeNull();
  });
});
