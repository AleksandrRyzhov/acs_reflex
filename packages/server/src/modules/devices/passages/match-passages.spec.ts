import { describe, expect, it } from 'bun:test';
import { eventKey, matchPassages, type MatchEvent, type MatchEventKind, type MatchInput } from './match-passages';

const T0 = Date.parse('2026-10-06T10:00:00Z');
const WINDOW_MS = 5_000; // замок 3 с + запас 2 с
const SETTLE_MS = 5_000;

let serial = 100n;
function at(kind: MatchEventKind, seconds: number): MatchEvent {
  serial += 1n;
  return { kind, occurredAt: new Date(T0 + seconds * 1_000), serialNo: serial };
}
const passage = (s: number) => at('passage', s);
const cause = (s: number) => at('cause', s);
const door = (s: number) => at('doorOpened', s);

function match(events: MatchEvent[], overrides: Partial<MatchInput> = {}) {
  return matchPassages({
    events,
    decided: new Set(),
    usedDoors: new Set(),
    windowMs: WINDOW_MS,
    settleMs: SETTLE_MS,
    // Журнал прочитан далеко за окнами: всё, что не подтверждено, — отказ.
    completeUntil: new Date(T0 + 3_600_000),
    order: 'latest',
    ...overrides,
  });
}

describe('matchPassages — фиксация прохода по датчику двери (ADR-0024)', () => {
  it('дверь открыта в окне после предъявления — проход подтверждён', () => {
    const p = passage(0);
    const d = door(2);
    const result = match([p, d]);
    expect(result.confirmed).toEqual([{ passage: p, door: d }]);
    expect(result.abandoned).toEqual([]);
  });

  it('дверь не открыта — отказ от прохода', () => {
    const p = passage(0);
    expect(match([p]).abandoned).toEqual([p]);
  });

  it('дверь открыта позже окна — отказ, открытие проходу не засчитано', () => {
    const p = passage(0);
    const result = match([p, door(6)]);
    expect(result.confirmed).toEqual([]);
    expect(result.abandoned).toEqual([p]);
  });

  it('открытие в ту же секунду, что и предъявление, — подтверждает (порядок по номеру внутри секунды)', () => {
    const p = passage(0);
    const d = door(0);
    expect(match([d, p].reverse()).confirmed).toEqual([{ passage: p, door: d }]);
  });

  it('открытие раньше предъявления проход не подтверждает', () => {
    const d = door(0);
    const p = passage(0);
    expect(match([d, p]).abandoned).toEqual([p]);
  });

  it('одно открытие подтверждает только один проход — последний перед ним', () => {
    const first = passage(0);
    const second = passage(1);
    const d = door(2);
    const result = match([first, second, d]);
    expect(result.confirmed).toEqual([{ passage: second, door: d }]);
    expect(result.abandoned).toEqual([first]);
  });

  it('два открытия подряд — подтверждены оба прохода', () => {
    const first = passage(0);
    const second = passage(1);
    const d1 = door(2);
    const d2 = door(4);
    const result = match([first, second, d1, d2]);
    expect(result.confirmed).toEqual([
      { passage: second, door: d1 },
      { passage: first, door: d2 },
    ]);
    expect(result.abandoned).toEqual([]);
  });

  it('кнопка выхода после предъявления забирает открытие себе — проход не подтверждён', () => {
    const p = passage(0);
    const result = match([p, cause(1), door(2)]);
    expect(result.confirmed).toEqual([]);
    expect(result.abandoned).toEqual([p]);
  });

  it('кнопка выхода перед предъявлением открытие у прохода не отнимает', () => {
    const p = passage(1);
    const d = door(2);
    expect(match([cause(0), p, d]).confirmed).toEqual([{ passage: p, door: d }]);
  });

  it('второе открытие одного прохода не подтверждает следующий за окном проход', () => {
    const p = passage(0);
    const late = passage(10);
    const result = match([p, door(1), door(2), late]);
    expect(result.confirmed.map((item) => item.passage)).toEqual([p]);
    expect(result.abandoned).toEqual([late]);
  });

  it('решённый проход не решается заново и открытия не берёт; использованное открытие не засчитывается снова', () => {
    const p = passage(0);
    const d = door(1);
    const result = match([p, d], { decided: new Set([eventKey(p)]), usedDoors: new Set([eventKey(d)]) });
    expect(result.confirmed).toEqual([]);
    expect(result.abandoned).toEqual([]);
    expect(result.nextDueAt).toBeNull();
  });

  it('окно ещё не закрыто — проход ждёт, а не объявляется отказом; срок — конец окна плюс ожидание', () => {
    const p = passage(0);
    const result = match([p], { completeUntil: new Date(T0 + WINDOW_MS + SETTLE_MS - 1) });
    expect(result.abandoned).toEqual([]);
    expect(result.nextDueAt).toEqual(new Date(T0 + WINDOW_MS + SETTLE_MS));
  });

  it('журнал ещё не прочитан ни разу — отказов нет', () => {
    const result = match([passage(0)], { completeUntil: null });
    expect(result.abandoned).toEqual([]);
    expect(result.nextDueAt).not.toBeNull();
  });

  it('подтверждение не ждёт конца окна: дверь уже открыта', () => {
    const p = passage(0);
    const d = door(1);
    const result = match([p, d], { completeUntil: null });
    expect(result.confirmed).toEqual([{ passage: p, door: d }]);
    expect(result.nextDueAt).toBeNull();
  });

  describe('турникет — первому в очереди', () => {
    const turnstile = { order: 'earliest' } as const;

    it('двое узнаны, повернул один — засчитано первому, второй не прошёл', () => {
      const first = passage(0);
      const second = passage(1);
      const d = door(2);
      const result = match([first, second, d], turnstile);
      expect(result.confirmed).toEqual([{ passage: first, door: d }]);
      expect(result.abandoned).toEqual([second]);
    });

    it('двое узнаны, два поворота — каждый по порядку', () => {
      const first = passage(0);
      const second = passage(1);
      const d1 = door(2);
      const d2 = door(3);
      expect(match([first, second, d1, d2], turnstile).confirmed).toEqual([
        { passage: first, door: d1 },
        { passage: second, door: d2 },
      ]);
    });

    it('первый вне окна к моменту поворота — поворот следующему', () => {
      const late = passage(0);
      const next = passage(4);
      const d = door(6);
      const result = match([late, next, d], turnstile);
      expect(result.confirmed).toEqual([{ passage: next, door: d }]);
      expect(result.abandoned).toEqual([late]);
    });
  });
});
