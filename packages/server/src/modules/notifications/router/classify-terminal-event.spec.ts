import { describe, expect, it } from 'bun:test';
import { classifyTerminalEvent, type ClassifiedRow } from './classify-terminal-event';

const PERSONA = '00000000-0000-4000-8000-000000000001';

// 0x5/0x4b — доступ по лицу; 0x5/0x06 — отказ: нет прав; 0x5/0x09 — карта не зарегистрирована;
// 0x5/0x1b — взлом двери; 0x5/0x1c — дверь не закрыта вовремя; 0x1/0x404 — вскрытие корпуса;
// 0x5/0x19 — дверь открыта (датчик); 0x2/0x400 — питание включено.
const row = (major: number, minor: number, extra: Partial<ClassifiedRow> = {}): ClassifiedRow => ({
  major,
  minor,
  personaId: null,
  fromTerritoryId: null,
  toTerritoryId: null,
  ...extra,
});

describe('classifyTerminalEvent', () => {
  it('доступ сотрудника без направления — проход', () => {
    expect(classifyTerminalEvent(row(0x5, 0x4b, { personaId: PERSONA }))).toEqual(['passage']);
  });

  it('доступ сотрудника снаружи внутрь — приход и проход', () => {
    expect(classifyTerminalEvent(row(0x5, 0x4b, { personaId: PERSONA, toTerritoryId: 1 }))).toEqual(['arrival', 'passage']);
  });

  it('доступ сотрудника изнутри наружу — уход и проход', () => {
    expect(classifyTerminalEvent(row(0x5, 0x4b, { personaId: PERSONA, fromTerritoryId: 1 }))).toEqual([
      'departure',
      'passage',
    ]);
  });

  it('доступ сотрудника между зонами — только проход', () => {
    expect(classifyTerminalEvent(row(0x5, 0x4b, { personaId: PERSONA, fromTerritoryId: 1, toTerritoryId: 2 }))).toEqual([
      'passage',
    ]);
  });

  it('отказ сотруднику — отказ', () => {
    expect(classifyTerminalEvent(row(0x5, 0x06, { personaId: PERSONA }))).toEqual(['denied']);
  });

  it('отказ без сотрудника — неизвестный', () => {
    expect(classifyTerminalEvent(row(0x5, 0x09))).toEqual(['unknownPerson']);
  });

  it('доступ без сотрудника — неизвестный', () => {
    expect(classifyTerminalEvent(row(0x5, 0x4b, { toTerritoryId: 1 }))).toEqual(['unknownPerson']);
  });

  it('взлом и дверь не закрыта вовремя — тревога двери', () => {
    expect(classifyTerminalEvent(row(0x5, 0x1b))).toEqual(['doorAlarm']);
    expect(classifyTerminalEvent(row(0x5, 0x1c))).toEqual(['doorAlarm']);
  });

  it('тревога не двери — вскрытие терминала', () => {
    expect(classifyTerminalEvent(row(0x1, 0x404))).toEqual(['deviceTamper']);
  });

  it('остальное — ничего: дверь открыта, питание, неизвестный код терминала', () => {
    expect(classifyTerminalEvent(row(0x5, 0x19))).toEqual([]);
    expect(classifyTerminalEvent(row(0x2, 0x400))).toEqual([]);
    expect(classifyTerminalEvent(row(0x3, 0x7777))).toEqual([]);
  });
});
