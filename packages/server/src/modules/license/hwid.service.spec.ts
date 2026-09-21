import { describe, expect, it } from 'bun:test';
import { HwidService } from './hwid.service';
import type { Hwid } from './hwid.types';

// Сравнение не обращается к конфигурации, поэтому для этих тестов
// достаточно пустой заглушки.
const service = new HwidService({} as never);

const base: Hwid = {
  cpuSerial: '10000000abcd1234',
  mac: 'dc:a6:32:11:22:33',
  sdCid: '035344534c33324780a1b2c3d400e1f2',
};

describe('HwidService.compare', () => {
  it('3 из 3 — точное совпадение', () => {
    const result = service.compare(base, { ...base });

    expect(result.matched).toBe(3);
    expect(result.verdict).toBe('exact');
    expect(result.changedComponents).toEqual([]);
  });

  it('2 из 3 — деградация: заменили SD-карту', () => {
    const result = service.compare(base, { ...base, sdCid: 'другая-карта' });

    expect(result.matched).toBe(2);
    expect(result.verdict).toBe('degraded');
    expect(result.changedComponents).toEqual(['sdCid']);
  });

  it('2 из 3 — деградация: заменили сетевую плату', () => {
    const result = service.compare(base, { ...base, mac: 'aa:bb:cc:dd:ee:ff' });

    expect(result.verdict).toBe('degraded');
    expect(result.changedComponents).toEqual(['mac']);
  });

  it('1 из 3 — другое устройство', () => {
    const result = service.compare(base, {
      ...base,
      mac: 'aa:bb:cc:dd:ee:ff',
      sdCid: 'другая-карта',
    });

    expect(result.matched).toBe(1);
    expect(result.verdict).toBe('mismatch');
  });

  it('0 из 3 — совершенно другое устройство', () => {
    const result = service.compare(base, {
      cpuSerial: 'x',
      mac: 'y',
      sdCid: 'z',
    });

    expect(result.matched).toBe(0);
    expect(result.verdict).toBe('mismatch');
  });

  it('карту переставили в другую плату — доступ закрыт', () => {
    // Ключевой сценарий защиты: SD-карту вынули и вставили в чужую Pi.
    // Совпадает только CID карты — этого недостаточно.
    const otherDevice = service.compare(base, {
      cpuSerial: 'чужая-плата',
      mac: 'чужой-mac',
      sdCid: base.sdCid,
    });

    expect(otherDevice.matched).toBe(1);
    expect(otherDevice.verdict).toBe('mismatch');
  });

  it('недоступный компонент не считается совпавшим', () => {
    // Иначе на железе без SD-карты пустое значение совпало бы
    // с пустым значением в лицензии, давая лишний «плюс».
    const result = service.compare({ ...base, sdCid: '' }, { ...base, sdCid: '' });

    expect(result.matched).toBe(2);
    expect(result.changedComponents).toContain('sdCid');
  });

  it('полностью пустой отпечаток не подходит ни к чему', () => {
    const empty: Hwid = { cpuSerial: '', mac: '', sdCid: '' };
    const result = service.compare(empty, empty);

    expect(result.matched).toBe(0);
    expect(result.verdict).toBe('mismatch');
  });

  it('сравнение чувствительно к регистру', () => {
    // MAC приводится к нижнему регистру при чтении, поэтому
    // расхождение регистра означает несовпадение данных.
    const result = service.compare(base, { ...base, mac: base.mac.toUpperCase() });

    expect(result.changedComponents).toContain('mac');
  });
});
