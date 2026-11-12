import { describe, expect, it } from 'bun:test';
import {
  ACCESS_EVENT_CATALOG,
  describeAccessEvent,
  DOOR_ALARM_CODES,
  DOOR_ALARM_KINDS,
  DOOR_OPENED_CODE,
  DOOR_OPENED_KIND,
  DOOR_UNLOCK_CAUSE_CODES,
  DOOR_UNLOCK_CAUSE_KINDS,
  EVENT_KINDS,
  eventKindTitle,
  EVENTS_LOST_KINDS,
  EXIT_BUTTON_PRESSED_CODE,
  EXIT_BUTTON_PRESSED_KIND,
  formatAccessEventCode,
  PASSAGE_CODES,
  PASSAGE_EVENT_KINDS,
  UNKNOWN_EVENT_KINDS,
  type EventKind,
} from '@reflex/shared';
import { ISAPI_EVENT_KINDS, isapiEventKind } from './isapi-event-kinds';

type Code = { major: number; minor: number };

const codesOf = (table: Readonly<Record<number, Readonly<Record<number, unknown>>>>): Code[] =>
  Object.entries(table).flatMap(([major, minors]) =>
    Object.keys(minors).map((minor) => ({ major: Number(major), minor: Number(minor) })),
  );

const label = ({ major, minor }: Code) => formatAccessEventCode(major, minor);
const kindsOf = (codes: readonly Code[]) => [...new Set(codes.map(({ major, minor }) => isapiEventKind(major, minor)))];

const oldCodes = codesOf(ACCESS_EVENT_CATALOG);
const tableCodes = codesOf(ISAPI_EVENT_KINDS);

describe('перевод кодов ISAPI в виды событий', () => {
  it('каждый код старого каталога переводится в вид с тем же описанием', () => {
    for (const code of oldCodes) {
      const old = describeAccessEvent(code.major, code.minor);
      const kind = isapiEventKind(code.major, code.minor);
      const definition = EVENT_KINDS[kind];
      expect(definition.category, label(code)).toBe(old.category);
      expect(definition.severity, label(code)).toBe(old.severity);
      expect(definition.storedByDefault, label(code)).toBe(old.storedByDefault);
      expect(eventKindTitle(kind, label(code)), label(code)).toBe(old.title);
      expect(definition.byCard === true, label(code)).toBe(old.byCard === true);
    }
  });

  it('в таблице перевода ровно коды старого каталога', () => {
    expect(tableCodes.map(label).sort()).toEqual(oldCodes.map(label).sort());
  });

  it('каждый известный вид достижим из таблицы', () => {
    const reached = new Set(kindsOf(tableCodes));
    const known = (Object.keys(EVENT_KINDS) as EventKind[]).filter(
      (kind) => !(UNKNOWN_EVENT_KINDS as readonly EventKind[]).includes(kind),
    );
    expect(known.filter((kind) => !reached.has(kind))).toEqual([]);
    for (const kind of UNKNOWN_EVENT_KINDS) expect(reached.has(kind), kind).toBe(false);
  });

  it('неизвестный код: тревога по major 0x1, иначе устройство — как в старом каталоге', () => {
    const unknown: Code[] = [
      { major: 0x1, minor: 0x7fff },
      { major: 0x2, minor: 0x7fff },
      { major: 0x3, minor: 0x7fff },
      { major: 0x5, minor: 0x7fff },
      // major, которого в таблице нет вовсе
      { major: 0x4, minor: 0x1 },
    ];
    expect(unknown.map(({ major, minor }) => isapiEventKind(major, minor))).toEqual([
      'alarm.unknown',
      'device.unknown',
      'device.unknown',
      'device.unknown',
      'device.unknown',
    ]);
    for (const code of unknown) {
      const old = describeAccessEvent(code.major, code.minor);
      const kind = isapiEventKind(code.major, code.minor);
      expect(EVENT_KINDS[kind].category, label(code)).toBe(old.category);
      expect(EVENT_KINDS[kind].severity, label(code)).toBe(old.severity);
      expect(EVENT_KINDS[kind].storedByDefault, label(code)).toBe(old.storedByDefault);
      expect(eventKindTitle(kind, label(code)), label(code)).toBe(old.title);
    }
  });

  it('minor различается по major', () => {
    expect(isapiEventKind(0x2, 0x400)).toBe('device.powerOn');
    expect(isapiEventKind(0x3, 0x400)).toBe('remote.doorOpened');
    expect(isapiEventKind(0x1, 0x407)).toBe('alarm.readerTamperRestored');
    expect(isapiEventKind(0x2, 0x407)).toBe('device.networkRestored');
  });

  it('коды с одним смыслом — один вид', () => {
    expect(isapiEventKind(0x5, 0x04)).toBe('denied.cardPinTimeout');
    expect(isapiEventKind(0x5, 0x05)).toBe('denied.cardPinTimeout');
  });

  it('ключи прототипа — неизвестный код, а не падение', () => {
    // `Object.hasOwn`, а не `in`: у вложенной таблицы нет унаследованных ключей.
    expect(isapiEventKind(Number('constructor'), 0x1)).toBe('device.unknown');
    expect(isapiEventKind(0x5, Number.NaN)).toBe('device.unknown');
  });

  it('смысловые наборы совпадают со старыми кодами', () => {
    expect(kindsOf(DOOR_ALARM_CODES).sort()).toEqual([...DOOR_ALARM_KINDS].sort());
    expect(isapiEventKind(DOOR_OPENED_CODE.major, DOOR_OPENED_CODE.minor)).toBe(DOOR_OPENED_KIND);
    expect(isapiEventKind(EXIT_BUTTON_PRESSED_CODE.major, EXIT_BUTTON_PRESSED_CODE.minor)).toBe(EXIT_BUTTON_PRESSED_KIND);
    expect(kindsOf(DOOR_UNLOCK_CAUSE_CODES).sort()).toEqual([...DOOR_UNLOCK_CAUSE_KINDS].sort());
    expect(kindsOf(PASSAGE_CODES).sort()).toEqual([...PASSAGE_EVENT_KINDS].sort());
    // Потеря событий на терминале — `STORAGE_ALARM_*` в device-events.ts.
    expect(kindsOf([{ major: 0x1, minor: 0x40b }, { major: 0x1, minor: 0x442 }]).sort()).toEqual(
      [...EVENTS_LOST_KINDS].sort(),
    );
  });

  it('проход — только по кодам проходов: обратный перевод набора не шире старого', () => {
    const passageCodes = tableCodes.filter(({ major, minor }) =>
      (PASSAGE_EVENT_KINDS as readonly EventKind[]).includes(isapiEventKind(major, minor)),
    );
    expect(passageCodes.map(label).sort()).toEqual(PASSAGE_CODES.map(label).sort());
  });
});
