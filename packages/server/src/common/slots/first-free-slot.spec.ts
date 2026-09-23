import { describe, expect, it } from 'bun:test';
import { firstFreeSlot } from './first-free-slot';

describe('firstFreeSlot', () => {
  it('пусто -> 1', () => {
    expect(firstFreeSlot([], 128)).toBe(1);
  });

  it('[1,2,3] -> 4', () => {
    expect(firstFreeSlot([1, 2, 3], 128)).toBe(4);
  });

  it('[1,3] -> 2', () => {
    expect(firstFreeSlot([1, 3], 128)).toBe(2);
  });

  it('всё занято -> null', () => {
    const used = Array.from({ length: 128 }, (_, index) => index + 1);
    expect(firstFreeSlot(used, 128)).toBeNull();
  });
});
