import { describe, expect, it } from 'bun:test';
import { ContiguousWindow } from './contiguous-window';

/** Serial order of what came out of the window. */
function drainNumbers(window: ContiguousWindow<number>): number[] {
  return window.drain();
}

describe('ContiguousWindow — курсор по непрерывному префиксу', () => {
  it('подряд идущие номера проходят сразу, курсор — последний из них', () => {
    const window = new ContiguousWindow<number>(10n);
    for (const n of [11, 12, 13]) window.add(BigInt(n), n);
    expect(drainNumbers(window)).toEqual([11, 12, 13]);
    expect(window.cursor).toBe(13n);
    expect(window.pendingCount).toBe(0);
  });

  it('выдача по времени: номер после большего — курсор не прыгает через дыру (recon: […8,10,11] → [9,12…])', () => {
    const window = new ContiguousWindow<number>(0n);
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 10, 11]) window.add(BigInt(n), n);
    expect(drainNumbers(window)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(window.cursor).toBe(8n);
    expect(window.pendingCount).toBe(2);
    expect(window.minPending).toBe(10n);

    for (const n of [9, 12, 13]) window.add(BigInt(n), n);
    expect(drainNumbers(window)).toEqual([9, 10, 11, 12, 13]);
    expect(window.cursor).toBe(13n);
    expect(window.minPending).toBeNull();
  });

  it('уже принятое (номер не больше курсора) и повтор номера не берутся', () => {
    const window = new ContiguousWindow<string>(5n);
    window.add(4n, 'старое');
    window.add(5n, 'курсор');
    window.add(7n, 'первое');
    window.add(7n, 'повтор');
    expect(window.pendingCount).toBe(1);
    window.add(6n, 'шесть');
    expect(window.drain()).toEqual(['шесть', 'первое']);
  });

  it('skipHole: курсор встаёт перед наименьшим ожидающим, дыра — диапазон пропущенного', () => {
    const window = new ContiguousWindow<number>(100n);
    for (const n of [105, 106, 109]) window.add(BigInt(n), n);
    expect(drainNumbers(window)).toEqual([]);
    expect(window.maxPending).toBe(109n);

    expect(window.skipHole()).toEqual({ from: 101n, to: 104n });
    expect(drainNumbers(window)).toEqual([105, 106]);
    expect(window.cursor).toBe(106n);

    expect(window.skipHole()).toEqual({ from: 107n, to: 108n });
    expect(drainNumbers(window)).toEqual([109]);
    expect(window.skipHole()).toBeNull();
  });
});
