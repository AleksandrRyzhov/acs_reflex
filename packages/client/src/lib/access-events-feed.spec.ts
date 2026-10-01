import { describe, expect, test } from 'bun:test';
import type { AccessEventEntry } from '@reflex/shared';
import { accessEventCursor, accessEventKey, compareAccessEvents, mergeNewestFirst, newestOf } from './access-events-feed';

const DEVICE_A = '0b1f6f2e-0000-4000-8000-00000000000a';
const DEVICE_B = '0b1f6f2e-0000-4000-8000-00000000000b';

function entry(second: number, deviceId = DEVICE_A, serialNo = second): AccessEventEntry {
  return {
    deviceId,
    serialNo: String(serialNo),
    occurredAt: new Date(Date.UTC(2026, 9, 1, 4, 0, second)).toISOString(),
  } as AccessEventEntry;
}

const keys = (rows: AccessEventEntry[]) => rows.map(accessEventKey);

describe('живая лента проходов', () => {
  test('порядок — первичный ключ по убыванию: время, затем устройство, затем номер числом', () => {
    expect(compareAccessEvents(entry(2), entry(1))).toBeLessThan(0);
    expect(compareAccessEvents(entry(1, DEVICE_B), entry(1, DEVICE_A))).toBeLessThan(0);
    // 10 > 9 числом, хотя строкой '10' < '9'.
    expect(compareAccessEvents(entry(1, DEVICE_A, 10), entry(1, DEVICE_A, 9))).toBeLessThan(0);
    expect(compareAccessEvents(entry(1), entry(1))).toBe(0);
  });

  test('хвост над списком — склейка', () => {
    const tail = [entry(5), entry(4)];
    const list = [entry(3), entry(2), entry(1)];
    expect(keys(mergeNewestFirst(tail, list))).toEqual(keys([...tail, ...list]));
  });

  test('перечитанный список новее хвоста и пересекается с ним — слияние по порядку без повторов', () => {
    const tail = [entry(4), entry(3)];
    const list = [entry(6), entry(5), entry(4), entry(3), entry(2)];
    expect(keys(mergeNewestFirst(tail, list))).toEqual(keys(list));
  });

  test('строки одной секунды разных устройств не теряются и не дублируются', () => {
    const tail = [entry(1, DEVICE_B, 7)];
    const list = [entry(1, DEVICE_B, 7), entry(1, DEVICE_A, 8), entry(0)];
    expect(keys(mergeNewestFirst(tail, list))).toEqual(keys(list));
  });

  test('пустая выборка — другая как есть', () => {
    const list = [entry(2), entry(1)];
    expect(mergeNewestFirst([], list)).toBe(list);
    expect(mergeNewestFirst(list, [])).toBe(list);
  });

  test('верхняя строка — самая новая из первых строк выборок', () => {
    expect(newestOf(undefined, undefined)).toBeUndefined();
    expect(newestOf(entry(3), entry(5))).toEqual(entry(5));
    expect(newestOf(undefined, entry(1))).toEqual(entry(1));
  });

  test('курсор строки — формат query сервера', () => {
    const row = entry(1, DEVICE_B, 42);
    expect(accessEventCursor(row)).toBe(`${row.occurredAt}|${DEVICE_B}|42`);
  });
});
