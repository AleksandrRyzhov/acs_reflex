import { describe, expect, it } from 'bun:test';
import {
  compareIntercomNumbers,
  countReceivingTerminals,
  isFaceTerminal,
  summarizeOrigin,
  type ReceivingTerminal,
} from './number-scope';

const terminals: ReceivingTerminal[] = [
  { id: 'a', territoryId: 1 },
  { id: 'b', territoryId: 1 },
  { id: 'c', territoryId: null },
  { id: 'd', territoryId: 2 },
];

describe('countReceivingTerminals — сколько терминалов получат номер', () => {
  it('все терминалы — каждый, в том числе без размещения', () => {
    expect(countReceivingTerminals(terminals, { allTerminals: true, deviceIds: [], territoryIds: [] })).toBe(4);
  });

  it('выбранный терминал и терминал зоны считаются один раз', () => {
    expect(countReceivingTerminals(terminals, { allTerminals: false, deviceIds: ['a'], territoryIds: [1] })).toBe(2);
    expect(countReceivingTerminals(terminals, { allTerminals: false, deviceIds: ['a', 'd'], territoryIds: [1] })).toBe(3);
  });

  it('терминал без размещения — только при явном выборе', () => {
    expect(countReceivingTerminals(terminals, { allTerminals: false, deviceIds: [], territoryIds: [1] })).toBe(2);
    expect(countReceivingTerminals(terminals, { allTerminals: false, deviceIds: ['c'], territoryIds: [] })).toBe(1);
    expect(countReceivingTerminals(terminals, { allTerminals: false, deviceIds: [], territoryIds: [] })).toBe(0);
  });
});

describe('isFaceTerminal', () => {
  it('терминал справочника — да, неизвестная модель — нет', () => {
    expect(isFaceTerminal('iflow.f-kd-3323pmc')).toBe(true);
    expect(isFaceTerminal('unknown')).toBe(false);
  });
});

describe('summarizeOrigin — подпись «откуда»', () => {
  it('все терминалы', () => {
    expect(summarizeOrigin({ allTerminals: true, territoryNames: ['Цех'], deviceNames: [] })).toEqual({ kind: 'all' });
  });

  it('одно или два имени — списком', () => {
    expect(summarizeOrigin({ allTerminals: false, territoryNames: ['Цех', 'Главный вход'], deviceNames: [] })).toEqual({
      kind: 'names',
      names: ['Цех', 'Главный вход'],
    });
    expect(summarizeOrigin({ allTerminals: false, territoryNames: [], deviceNames: ['Проходная'] })).toEqual({
      kind: 'names',
      names: ['Проходная'],
    });
  });

  it('больше двух — счётчики терминалов и зон', () => {
    expect(
      summarizeOrigin({ allTerminals: false, territoryNames: ['Цех'], deviceNames: ['Проходная', 'КПП'] }),
    ).toEqual({ kind: 'counts', terminals: 2, zones: 1 });
    expect(
      summarizeOrigin({ allTerminals: false, territoryNames: ['Цех', 'Склад', 'Офис'], deviceNames: [] }),
    ).toEqual({ kind: 'counts', terminals: 0, zones: 3 });
  });
});

describe('compareIntercomNumbers', () => {
  it('по числу, не по строке: 2 раньше 10', () => {
    expect(compareIntercomNumbers('2', '10')).toBeLessThan(0);
    expect(compareIntercomNumbers('10', '2')).toBeGreaterThan(0);
    expect(compareIntercomNumbers('5', '5')).toBe(0);
  });
});
