import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import { buildTimeUpdate, clockNeedsUpdate, median, readDeviceTime, serverUtcOffsetMinutes } from './device-time';

const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const timeSample = () => parseXml(readFileSync(join(SAMPLES, 'system/time.xml'), 'utf8'));

const time = (localTime: string, timeZone = 'CST-3:00:00', timeMode = 'manual') =>
  parseXml(`<Time><timeMode>${timeMode}</timeMode><localTime>${localTime}</localTime><timeZone>${timeZone}</timeZone></Time>`);

describe('readDeviceTime', () => {
  test('образец терминала: время со смещением, пояс, режим', () => {
    const reading = readDeviceTime(timeSample());
    expect(reading.instant?.toISOString()).toBe('2026-09-27T20:54:42.000Z');
    expect(reading.timeMode).toBe('manual');
    expect(reading.zone).toEqual({ offsetMinutes: 180, hasDst: false });
  });

  test('время без смещения читается в поясе терминала, а не сервера', () => {
    const reading = readDeviceTime(time('2026-09-28T00:32:37', 'CST-3:00:00'));
    expect(reading.instant?.toISOString()).toBe('2026-09-27T21:32:37.000Z');
  });

  test('без смещения и с непонятным поясом — времени нет, а не догадка', () => {
    const reading = readDeviceTime(time('2026-09-28T00:32:37', 'Europe/Minsk'));
    expect(reading.instant).toBeNull();
    expect(reading.zone).toBeNull();
  });

  test('нечитаемое время — null', () => {
    expect(readDeviceTime(time('вчера')).instant).toBeNull();
    expect(readDeviceTime(parseXml('<Time/>'))).toEqual({ instant: null, timeMode: null, zone: null });
  });
});

describe('clockNeedsUpdate', () => {
  const reading = readDeviceTime(time('2026-09-28T00:32:37+03:00'));

  test('расхождение в пределах 3 с при том же поясе — не трогаем', () => {
    expect(clockNeedsUpdate(reading, 3_000, 180, 3_000)).toBe(false);
    expect(clockNeedsUpdate(reading, -3_000, 180, 3_000)).toBe(false);
  });

  test('больше 3 с в любую сторону — выставляем', () => {
    expect(clockNeedsUpdate(reading, 3_001, 180, 3_000)).toBe(true);
    expect(clockNeedsUpdate(reading, -3_001, 180, 3_000)).toBe(true);
  });

  test('верное время, но другой пояс — выставляем', () => {
    expect(clockNeedsUpdate(reading, 0, 120, 3_000)).toBe(true);
  });

  test('пояс с правилами перехода на летнее время — выставляем фиксированное смещение', () => {
    const dst = readDeviceTime(time('2026-09-28T00:32:37+03:00', 'CST-3:00:00DST01:00:00,M3.5.0/02:00:00,M10.5.0/03:00:00'));
    expect(clockNeedsUpdate(dst, 0, 180, 3_000)).toBe(true);
  });

  test('режим NTP сам по себе — не повод для записи', () => {
    const ntp = readDeviceTime(time('2026-09-28T00:32:37+03:00', 'CST-3:00:00', 'NTP'));
    expect(clockNeedsUpdate(ntp, 0, 180, 3_000)).toBe(false);
  });
});

describe('buildTimeUpdate', () => {
  test('ручной режим, время со смещением и пояс в формате терминала', () => {
    const body = buildTimeUpdate(timeSample(), new Date('2026-09-29T11:00:00.700Z'), 180);
    const root = parseXml(body);
    expect(root.childText('timeMode')).toBe('manual');
    expect(root.childText('localTime')).toBe('2026-09-29T14:00:00+03:00');
    expect(root.childText('timeZone')).toBe('CST-3:00:00');
    expect(body.startsWith('<?xml')).toBe(true);
  });

  test('чтение → изменение → запись: неуправляемые поля уходят как были', () => {
    const current = parseXml(
      '<Time version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><timeMode>NTP</timeMode><localTime>2026-01-01T00:00:00+05:00</localTime><timeZone>CST-5:00:00</timeZone><satelliteInterval>60</satelliteInterval></Time>',
    );
    const root = parseXml(buildTimeUpdate(current, new Date('2026-09-29T11:00:00Z'), -300));
    expect(root.attribute('version')).toBe('2.0');
    expect(root.childText('satelliteInterval')).toBe('60');
    expect(root.childText('timeMode')).toBe('manual');
    expect(root.childText('localTime')).toBe('2026-09-29T06:00:00-05:00');
    expect(root.childText('timeZone')).toBe('CST+5:00:00');
  });

  test('терминал не прислал поле — оно добавляется', () => {
    const root = parseXml(buildTimeUpdate(parseXml('<Time/>'), new Date('2026-09-29T11:00:00Z'), 0));
    expect(root.elements.map((element) => element.localName)).toEqual(['timeMode', 'localTime', 'timeZone']);
  });
});

describe('serverUtcOffsetMinutes', () => {
  test('знак — к востоку от UTC, как в ISO; не отрицательный ноль', () => {
    const previous = process.env.TZ;
    try {
      process.env.TZ = 'Europe/Minsk';
      expect(serverUtcOffsetMinutes(Date.parse('2026-09-29T11:00:00Z'))).toBe(180);
      process.env.TZ = 'UTC';
      expect(Object.is(serverUtcOffsetMinutes(Date.parse('2026-09-29T11:00:00Z')), 0)).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe('median', () => {
  test('нечётное, чётное, пустое', () => {
    expect(median([5, -1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
