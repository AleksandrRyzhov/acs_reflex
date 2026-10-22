import { describe, expect, test } from 'bun:test';
import type { QueryKey } from '@tanstack/react-query';
import { InvalidationBatcher } from './invalidation-batcher';

const URGENT: QueryKey = ['journal', 'doorAlarms'];

function setup(hidden = false) {
  const flushes: QueryKey[][] = [];
  const state = { hidden };
  const batcher = new InvalidationBatcher({
    delayMs: 5,
    flush: (keys) => flushes.push([...keys]),
    isHidden: () => state.hidden,
    urgent: [URGENT],
  });
  return { batcher, flushes, state };
}

describe('InvalidationBatcher', () => {
  test('кадры окна — один вызов с ключами без повторов', async () => {
    const { batcher, flushes } = setup();

    batcher.add([['personas'], ['journal', 'newer']]);
    batcher.add([['personas']]);
    batcher.add([['devices'], ['journal', 'newer']]);
    await Bun.sleep(15);

    expect(flushes).toEqual([[['personas'], ['journal', 'newer'], ['devices']]]);
  });

  test('свёрнутая вкладка: обычное ждёт, срочное уходит сразу, возврат отдаёт отложенное', async () => {
    const { batcher, flushes, state } = setup(true);

    batcher.add([['personas'], URGENT]);
    await Bun.sleep(15);
    expect(flushes).toEqual([[URGENT]]);

    state.hidden = false;
    batcher.resume();
    expect(flushes).toEqual([[URGENT], [['personas']]]);

    batcher.resume();
    expect(flushes).toHaveLength(2);
  });

  test('после dispose ничего не уходит', async () => {
    const { batcher, flushes } = setup();

    batcher.add([['personas']]);
    batcher.dispose();
    await Bun.sleep(15);

    expect(flushes).toEqual([]);
  });
});
