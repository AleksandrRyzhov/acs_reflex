import { describe, expect, it } from 'bun:test';
import { zktecoEventKind } from './zkteco-event-kinds';

describe('zktecoEventKind', () => {
  it('проход по карте и лицу', () => {
    expect(zktecoEventKind(0)).toBe('passage.card');
    expect(zktecoEventKind(0, 15)).toBe('passage.face');
    expect(zktecoEventKind(232)).toBe('passage.face');
  });

  it('отказы и тревоги', () => {
    expect(zktecoEventKind(27)).toBe('denied.cardUnknown');
    expect(zktecoEventKind(24)).toBe('denied.antipassback');
    expect(zktecoEventKind(101)).toBe('alarm.duress');
    expect(zktecoEventKind(102)).toBe('door.forcedOpen');
  });

  it('неизвестный код', () => {
    expect(zktecoEventKind(999)).toBe('device.unknown');
    expect(zktecoEventKind(150)).toBe('alarm.unknown');
  });
});
