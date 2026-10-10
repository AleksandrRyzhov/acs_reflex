import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ACCESS_EVENT_CATALOG,
  ACCESS_EVENT_CATEGORIES,
  DOOR_ALARM_CODES,
  describeAccessEvent,
  formatAccessEventCode,
  isDoorAlarm,
  isKnownAccessEvent,
  type AccessEventDefinition,
} from './access-catalog';

// Образцы с живого терминала, шаг 85.
const RECON = new URL('../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string): unknown => JSON.parse(readFileSync(fileURLToPath(new URL(path, RECON)), 'utf8'));

const entries: Array<{ major: number; minor: number; definition: AccessEventDefinition }> = Object.entries(
  ACCESS_EVENT_CATALOG,
).flatMap(([major, minors]) =>
  Object.entries(minors).map(([minor, definition]) => ({ major: Number(major), minor: Number(minor), definition })),
);

const code = (major: number, minor: number) => formatAccessEventCode(major, minor);

describe('каталог событий доступа', () => {
  it('коды — smallint: так они лежат в events', () => {
    for (const { major, minor } of entries) {
      expect([0x1, 0x2, 0x3, 0x5]).toContain(major);
      expect(Number.isInteger(minor) && minor >= 0 && minor <= 32767, code(major, minor)).toBe(true);
    }
  });

  it('у каждого кода — известная категория и русское название', () => {
    for (const { major, minor, definition } of entries) {
      expect(Object.keys(ACCESS_EVENT_CATEGORIES), code(major, minor)).toContain(definition.category);
      expect(definition.title, code(major, minor)).toMatch(/^[А-ЯЁ«]/);
    }
  });

  it('названия не повторяются (кроме 0x5/0x4 и 0x5/0x5 — в таблице кодов это одно событие)', () => {
    const seen = new Map<string, string>();
    for (const { major, minor, definition } of entries) {
      if (major === 0x5 && minor === 0x5) continue;
      expect(seen.get(definition.title), `${code(major, minor)}: ${definition.title}`).toBeUndefined();
      seen.set(definition.title, code(major, minor));
    }
  });

  it('шум по умолчанию не хранится — ровно этот список (план и ADR-0011, п. 10)', () => {
    const notStored = entries.filter((entry) => !entry.definition.storedByDefault).map((e) => code(e.major, e.minor));
    expect(notStored.sort()).toEqual(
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

  it('взлом двери и «дверь не закрыта» — тревоги двери (нотификации шага 105)', () => {
    for (const minor of [0x1b, 0x1c]) {
      expect(describeAccessEvent(0x5, minor)).toMatchObject({ category: 'door', severity: 'alarm', storedByDefault: true });
    }
  });

  it('«нет памяти для событий» — тревога: часть журнала терминала потеряна', () => {
    for (const minor of [0x40b, 0x442]) {
      expect(describeAccessEvent(0x1, minor)).toMatchObject({ category: 'alarm', severity: 'alarm' });
    }
  });

  it('проход по лицу и по карте — «проход», отказ — «отказ»', () => {
    expect(describeAccessEvent(0x5, 0x4b)).toMatchObject({ category: 'passage', title: 'Доступ по лицу' });
    expect(describeAccessEvent(0x5, 0x01)).toMatchObject({ category: 'passage', title: 'Доступ по карте' });
    expect(describeAccessEvent(0x5, 0x06)).toMatchObject({ category: 'denied', severity: 'warning' });
  });

  it('minor различается по major: 0x400 — питание у 0x2 и удалённое открытие у 0x3', () => {
    expect(describeAccessEvent(0x2, 0x400).title).toBe('Питание включено');
    expect(describeAccessEvent(0x3, 0x400)).toMatchObject({ category: 'remote', title: 'Дверь открыта удалённо' });
  });

  describe('неизвестный код', () => {
    it('хранится и называется номером кода, как в event-codes.md', () => {
      expect(describeAccessEvent(0x5, 0x9999)).toEqual({
        category: 'device',
        severity: 'info',
        storedByDefault: true,
        title: 'Событие устройства 0x5/0x9999',
      });
    });

    it('тревога остаётся тревогой', () => {
      expect(describeAccessEvent(0x1, 0x9999).category).toBe('alarm');
    });

    it('неизвестный major — «устройство»', () => {
      expect(describeAccessEvent(0x4, 0xa1).category).toBe('device');
      expect(isKnownAccessEvent(0x4, 0xa1)).toBe(false);
    });
  });

  describe('образцы живого терминала F-KD-3323PMC', () => {
    /**
     * Коды, которые терминал объявляет, но которых нет в event-codes.md, —
     * названий для них нет, описание запасное. Если прошивка документацию
     * догонит — перенести в каталог.
     */
    const UNDOCUMENTED = ['0x2/0x960', '0x2/0x961', '0x3/0x982', '0x3/0x983', '0x5/0xef', '0x5/0xf3', '0x5/0xf4'];

    it('каждый код из AcsEvent/capabilities — в каталоге (кроме недокументированных)', () => {
      const cond = (sample('events/acsEvent-capabilities.json') as { AcsEvent: { AcsEventCond: Record<string, unknown> } })
        .AcsEvent.AcsEventCond;
      const lists: Record<string, number> = { minorAlarm: 0x1, minorException: 0x2, minorOperation: 0x3, minorEvent: 0x5 };
      const missing: string[] = [];
      for (const [field, major] of Object.entries(lists)) {
        const opt = (cond[field] as { '@opt': string })['@opt'];
        for (const minor of opt.split(',').map(Number)) {
          if (!isKnownAccessEvent(major, minor)) missing.push(code(major, minor));
        }
      }
      expect(missing.sort()).toEqual([...UNDOCUMENTED].sort());
    });

    it('каждое событие, записанное с терминала на разведке, — в каталоге', () => {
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
        const list = (sample(file) as { AcsEvent: { InfoList?: Array<{ major: number; minor: number }> } }).AcsEvent
          .InfoList;
        for (const event of list ?? []) {
          expect(isKnownAccessEvent(event.major, event.minor), `${file}: ${code(event.major, event.minor)}`).toBe(true);
          checked += 1;
        }
      }
      // Файлы не пусты — иначе тест ничего не проверил бы.
      expect(checked).toBeGreaterThan(50);
    });
  });
});

describe('тревоги двери (шаг 105)', () => {
  it('взлом и «не закрыта вовремя» — в каталоге, хранятся, важность «тревога»', () => {
    expect(DOOR_ALARM_CODES.map(({ major, minor }) => code(major, minor))).toEqual(['0x5/0x1b', '0x5/0x1c']);
    for (const { major, minor } of DOOR_ALARM_CODES) {
      expect(describeAccessEvent(major, minor)).toMatchObject({ category: 'door', severity: 'alarm', storedByDefault: true });
    }
  });

  it('isDoorAlarm — только эти два кода: ни «дверь открыта», ни вскрытие корпуса', () => {
    expect(isDoorAlarm(0x5, 0x1b)).toBe(true);
    expect(isDoorAlarm(0x5, 0x1c)).toBe(true);
    expect(isDoorAlarm(0x5, 0x19)).toBe(false);
    expect(isDoorAlarm(0x1, 0x404)).toBe(false);
    expect(isDoorAlarm(0x1, 0x1b)).toBe(false);
  });
});
