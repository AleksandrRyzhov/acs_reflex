import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DOOR_ALARM_KINDS,
  DOOR_OPENED_KIND,
  DOOR_UNLOCK_CAUSE_KINDS,
  EVENT_KINDS,
  EVENTS_LOST_KINDS,
  EXIT_BUTTON_PRESSED_KIND,
  UNKNOWN_EVENT_KINDS,
  type EventKind,
} from '@reflex/shared';
import { ISAPI_EVENT_KINDS, isapiEventKind } from './isapi-event-kinds';

type Code = { major: number; minor: number };

const tableCodes: Code[] = Object.entries(ISAPI_EVENT_KINDS).flatMap(([major, minors]) =>
  Object.keys(minors).map((minor) => ({ major: Number(major), minor: Number(minor) })),
);

/** Номер кода как в event-codes.md: `0x5/0x4b`. */
const label = ({ major, minor }: Code) => `0x${major.toString(16)}/0x${minor.toString(16)}`;
const kindsOf = (codes: readonly Code[]) => [...new Set(codes.map(({ major, minor }) => isapiEventKind(major, minor)))];
const codesOfKind = (kind: EventKind) => tableCodes.filter(({ major, minor }) => isapiEventKind(major, minor) === kind);

// Образцы с живого терминала, шаг 85.
const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(path, RECON)), 'utf8'));
const isKnown = (major: number, minor: number) => Object.hasOwn(ISAPI_EVENT_KINDS, major) && Object.hasOwn(ISAPI_EVENT_KINDS[major]!, minor);

describe('перевод кодов ISAPI в виды событий', () => {
  it('коды — smallint: так они лежат в events', () => {
    for (const code of tableCodes) {
      expect([0x1, 0x2, 0x3, 0x5]).toContain(code.major);
      expect(Number.isInteger(code.minor) && code.minor >= 0 && code.minor <= 32767, label(code)).toBe(true);
    }
  });

  it('каждый известный вид достижим из таблицы, неизвестные — нет', () => {
    const reached = new Set(kindsOf(tableCodes));
    const known = (Object.keys(EVENT_KINDS) as EventKind[]).filter(
      (kind) => !(UNKNOWN_EVENT_KINDS as readonly EventKind[]).includes(kind),
    );
    expect(known.filter((kind) => !reached.has(kind))).toEqual([]);
    for (const kind of UNKNOWN_EVENT_KINDS) expect(reached.has(kind), kind).toBe(false);
  });

  it('неизвестный код: тревога по major 0x1, иначе устройство', () => {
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

  it('проход по лицу и по карте — «проход», отказ — «отказ»', () => {
    expect(isapiEventKind(0x5, 0x4b)).toBe('passage.face');
    expect(isapiEventKind(0x5, 0x01)).toBe('passage.card');
    expect(EVENT_KINDS[isapiEventKind(0x5, 0x06)]).toMatchObject({ category: 'denied', severity: 'warning' });
  });

  it('шум по умолчанию не хранится — ровно эти коды (ADR-0011, п. 10)', () => {
    const notStored = tableCodes.filter(({ major, minor }) => !EVENT_KINDS[isapiEventKind(major, minor)].storedByDefault);
    expect(notStored.map(label).sort()).toEqual(
      [
        '0x3/0x70', // удалённый вход
        '0x3/0x71', // удалённый выход
        '0x3/0x79', // открытие потока событий
        '0x3/0x7a', // закрытие потока событий
        '0x3/0x41f', // шифрование M1 включено — настройки карт выставляет сервер (шаг 139)
        '0x3/0x420', // шифрование M1 выключено
        '0x3/0x421', // NFC включено
        '0x3/0x422', // NFC выключено
        '0x5/0x15', // замок открыт
        '0x5/0x16', // замок закрыт
      ].sort(),
    );
  });

  it('смысловые наборы — ровно эти коды', () => {
    // Тревоги двери (шаг 105): взлом, затем «не закрыта вовремя» — порядок читает отчёт «Нарушения».
    expect(DOOR_ALARM_KINDS.map((kind) => codesOfKind(kind).map(label))).toEqual([['0x5/0x1b'], ['0x5/0x1c']]);
    expect(codesOfKind(DOOR_OPENED_KIND).map(label)).toEqual(['0x5/0x19']);
    expect(codesOfKind(EXIT_BUTTON_PRESSED_KIND).map(label)).toEqual(['0x5/0x17']);
    expect(DOOR_UNLOCK_CAUSE_KINDS.flatMap((kind) => codesOfKind(kind).map(label)).sort()).toEqual(
      ['0x3/0x400', '0x5/0x17'].sort(),
    );
    expect(EVENTS_LOST_KINDS.flatMap((kind) => codesOfKind(kind).map(label)).sort()).toEqual(['0x1/0x40b', '0x1/0x442']);
    // Не тревоги двери: «дверь открыта», вскрытие корпуса.
    expect(DOOR_ALARM_KINDS as readonly EventKind[]).not.toContain(isapiEventKind(0x5, 0x19));
    expect(DOOR_ALARM_KINDS as readonly EventKind[]).not.toContain(isapiEventKind(0x1, 0x404));
  });

  it('проход — только коды major 0x5', () => {
    const passageCodes = tableCodes.filter(({ major, minor }) => EVENT_KINDS[isapiEventKind(major, minor)].category === 'passage');
    expect(passageCodes.length).toBeGreaterThan(20);
    for (const code of passageCodes) expect(code.major, label(code)).toBe(0x5);
  });

  describe('образцы живого терминала F-KD-3323PMC', () => {
    /**
     * Коды, которые терминал объявляет, но которых нет в event-codes.md, —
     * названий для них нет, вид неизвестный. Если прошивка документацию
     * догонит — перенести в таблицу.
     */
    const UNDOCUMENTED = ['0x2/0x960', '0x2/0x961', '0x3/0x982', '0x3/0x983', '0x5/0xef', '0x5/0xf3', '0x5/0xf4'];

    it('каждый код из AcsEvent/capabilities — в таблице (кроме недокументированных)', () => {
      const cond = (sample('events/acsEvent-capabilities.json') as { AcsEvent: { AcsEventCond: Record<string, unknown> } })
        .AcsEvent.AcsEventCond;
      const lists: Record<string, number> = { minorAlarm: 0x1, minorException: 0x2, minorOperation: 0x3, minorEvent: 0x5 };
      const missing: string[] = [];
      for (const [field, major] of Object.entries(lists)) {
        const opt = (cond[field] as { '@opt': string })['@opt'];
        for (const minor of opt.split(',').map(Number)) {
          if (!isKnown(major, minor)) missing.push(label({ major, minor }));
        }
      }
      expect(missing.sort()).toEqual([...UNDOCUMENTED].sort());
    });

    it('каждое событие, записанное с терминала на разведке, — в таблице', () => {
      const files = [
        'behavior/acsEvent-page1.json',
        'behavior/acsEvent-major3-before.json',
        'behavior/acsEvent-major3-after.json',
        'behavior/acsEvent-beginSerialNo-endMax.json',
        'stream/journal-same-period.json',
        'stream/journal-picEnable.json',
      ];
      let checked = 0;
      for (const file of files) {
        const list = (sample(file) as { AcsEvent: { InfoList?: Code[] } }).AcsEvent.InfoList;
        for (const event of list ?? []) {
          expect(isKnown(event.major, event.minor), `${file}: ${label(event)}`).toBe(true);
          checked += 1;
        }
      }
      // Файлы не пусты — иначе тест ничего не проверил бы.
      expect(checked).toBeGreaterThan(50);
    });
  });
});
