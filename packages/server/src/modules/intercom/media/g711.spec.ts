import { describe, expect, it } from 'bun:test';
import { linearToUlaw, pcmaToPcmu, pcmuToPcma } from './g711';

describe('G.711', () => {
  it('тишина: линейный ноль — µ-law 0xFF, он же в A-law 0xD5', () => {
    expect(linearToUlaw(0)).toBe(0xff);
    expect(pcmuToPcma(Uint8Array.of(0xff))[0]).toBe(0xd5);
    expect(pcmaToPcmu(Uint8Array.of(0xd5))[0]).toBe(0xfe);
  });

  it('длина сохраняется, громкий отсчёт не схлопывается в тишину', () => {
    const ulaw = Uint8Array.of(linearToUlaw(8_000), linearToUlaw(-8_000));
    expect(ulaw[0]).not.toBe(0xff);
    const alaw = pcmuToPcma(ulaw);
    const back = pcmaToPcmu(alaw);
    expect(alaw).toHaveLength(2);
    expect(back).toHaveLength(2);
    expect(back[0]).not.toBe(0xff);
    expect(back[1]).not.toBe(0xff);
  });
});
