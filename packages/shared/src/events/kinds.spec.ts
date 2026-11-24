import { describe, expect, it } from 'bun:test';
import {
  EVENT_KIND_CATEGORIES,
  EVENT_KINDS,
  eventKindTitle,
  isEventKind,
  PASSAGE_EVENT_KINDS,
  storedEventKind,
  UNKNOWN_EVENT_KINDS,
  type EventKind,
} from './kinds';

const kinds = Object.keys(EVENT_KINDS) as EventKind[];

describe('виды событий', () => {
  it('ключ вида — группа и имя латиницей', () => {
    for (const kind of kinds) expect(kind).toMatch(/^[a-z]+\.[a-z][A-Za-z0-9]*$/);
  });

  it('у каждого вида есть название и категория из списка', () => {
    for (const kind of kinds) {
      const definition = EVENT_KINDS[kind];
      expect(Object.keys(EVENT_KIND_CATEGORIES), kind).toContain(definition.category);
      expect(definition.title, kind).toMatch(/^[А-ЯЁ«]/);
    }
  });

  it('названия видов не повторяются: один вид — одно название', () => {
    const known = kinds.filter((kind) => !(UNKNOWN_EVENT_KINDS as readonly string[]).includes(kind));
    const titles = known.map((kind) => EVENT_KINDS[kind].title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('шаблон кода — только у неизвестных видов', () => {
    const withCode = kinds.filter((kind) => EVENT_KINDS[kind].title.includes('{code}'));
    expect(withCode.sort()).toEqual([...UNKNOWN_EVENT_KINDS].sort());
    for (const kind of kinds) expect(EVENT_KINDS[kind].title.replace('{code}', ''), kind).not.toMatch(/[{}]/);
  });

  it('вид из строки БД: чужой ключ и NULL — device.unknown', () => {
    expect(storedEventKind('door.forcedOpen')).toBe('door.forcedOpen');
    expect(storedEventKind('alarm.unknown')).toBe('alarm.unknown');
    for (const value of [null, '', 'passage.removedLater', 'constructor', '__proto__']) {
      expect(storedEventKind(value), String(value)).toBe('device.unknown');
    }
  });

  it('isEventKind не принимает чужое и ключи прототипа', () => {
    expect(isEventKind('passage.face')).toBe(true);
    expect(isEventKind('device.unknown')).toBe(true);
    for (const value of ['constructor', 'toString', '__proto__', 'hasOwnProperty', '', 'passage', 'passage.Face']) {
      expect(isEventKind(value), value).toBe(false);
    }
  });

  it('название неизвестного вида — с кодом производителя', () => {
    expect(eventKindTitle('device.unknown', '0x5/0x99')).toBe('Событие устройства 0x5/0x99');
    expect(eventKindTitle('alarm.unknown', '0x1/0x7fff')).toBe('Событие устройства 0x1/0x7fff');
    expect(eventKindTitle('device.unknown', null)).toBe('Событие устройства');
  });

  it('название известного вида не зависит от кода', () => {
    expect(eventKindTitle('passage.face', '0x5/0x4b')).toBe('Доступ по лицу');
    expect(eventKindTitle('passage.face', null)).toBe('Доступ по лицу');
  });

  it('неизвестный код хранится и не выдаёт себя за тревогу по важности', () => {
    for (const kind of UNKNOWN_EVENT_KINDS) {
      expect(EVENT_KINDS[kind].storedByDefault, kind).toBe(true);
      expect(EVENT_KINDS[kind].severity, kind).toBe('info');
    }
    expect(EVENT_KINDS['alarm.unknown'].category).toBe('alarm');
    expect(EVENT_KINDS['device.unknown'].category).toBe('device');
  });

  it('проходы — ровно виды категории passage', () => {
    expect(PASSAGE_EVENT_KINDS.length).toBeGreaterThan(0);
    expect([...PASSAGE_EVENT_KINDS].sort()).toEqual(kinds.filter((kind) => EVENT_KINDS[kind].category === 'passage').sort());
  });
});
