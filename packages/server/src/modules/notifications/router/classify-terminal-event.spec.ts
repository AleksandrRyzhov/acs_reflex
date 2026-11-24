import { describe, expect, it } from 'bun:test';
import type { EventKind } from '@reflex/shared';
import { classifyTerminalEvent, type ClassifiedRow } from './classify-terminal-event';

const PERSONA = '00000000-0000-4000-8000-000000000001';

const row = (kind: EventKind, extra: Partial<ClassifiedRow> = {}): ClassifiedRow => ({
  kind,
  personaId: null,
  fromTerritoryId: null,
  toTerritoryId: null,
  ...extra,
});

describe('classifyTerminalEvent', () => {
  it('доступ сотрудника без направления — проход', () => {
    expect(classifyTerminalEvent(row('passage.face', { personaId: PERSONA }))).toEqual(['passage']);
  });

  it('доступ сотрудника снаружи внутрь — приход и проход', () => {
    expect(classifyTerminalEvent(row('passage.face', { personaId: PERSONA, toTerritoryId: 1 }))).toEqual([
      'arrival',
      'passage',
    ]);
  });

  it('доступ сотрудника изнутри наружу — уход и проход', () => {
    expect(classifyTerminalEvent(row('passage.card', { personaId: PERSONA, fromTerritoryId: 1 }))).toEqual([
      'departure',
      'passage',
    ]);
  });

  it('доступ сотрудника между зонами — только проход', () => {
    expect(
      classifyTerminalEvent(row('passage.face', { personaId: PERSONA, fromTerritoryId: 1, toTerritoryId: 2 })),
    ).toEqual(['passage']);
  });

  it('отказ сотруднику — отказ', () => {
    expect(classifyTerminalEvent(row('denied.noPermission', { personaId: PERSONA }))).toEqual(['denied']);
  });

  it('отказ без сотрудника — неизвестный', () => {
    expect(classifyTerminalEvent(row('denied.cardUnknown'))).toEqual(['unknownPerson']);
  });

  it('доступ без сотрудника — неизвестный', () => {
    expect(classifyTerminalEvent(row('passage.face', { toTerritoryId: 1 }))).toEqual(['unknownPerson']);
  });

  it('взлом и дверь не закрыта вовремя — тревога двери', () => {
    expect(classifyTerminalEvent(row('door.forcedOpen'))).toEqual(['doorAlarm']);
    expect(classifyTerminalEvent(row('door.notClosedInTime'))).toEqual(['doorAlarm']);
  });

  it('тревога не двери — вскрытие терминала', () => {
    expect(classifyTerminalEvent(row('alarm.caseTampered'))).toEqual(['deviceTamper']);
  });

  it('вскрытие терминала — только тревоги важности alarm (T050)', () => {
    for (const kind of [
      'alarm.caseTampered',
      'alarm.readerTampered',
      'alarm.doorModuleTampered',
      'alarm.duress',
      'alarm.eventStorageFull',
    ] as const) {
      expect(classifyTerminalEvent(row(kind)), kind).toEqual(['deviceTamper']);
    }
    // Восстановление датчика, превышение попыток, неизвестный код тревоги — не повод для 🛠.
    for (const kind of [
      'alarm.caseTamperRestored',
      'alarm.readerTamperRestored',
      'alarm.cardAttemptsExceeded',
      'alarm.doorPasswordAttemptsExceeded',
      'alarm.unknown',
    ] as const) {
      expect(classifyTerminalEvent(row(kind)), kind).toEqual([]);
    }
  });

  it('остальное — ничего: дверь открыта, питание, неизвестный код терминала', () => {
    expect(classifyTerminalEvent(row('door.opened'))).toEqual([]);
    expect(classifyTerminalEvent(row('device.powerOn'))).toEqual([]);
    expect(classifyTerminalEvent(row('device.unknown'))).toEqual([]);
  });
});
