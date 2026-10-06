import { describe, expect, test } from 'bun:test';
import type { JournalEntry } from '@reflex/shared';
import { compareJournalEntries, journalEntryCursor, journalEntryKey, mergeNewestFirst, newestOf } from './journal-feed';

function entry(second: number, id = second): JournalEntry {
  return {
    id: String(id),
    occurredAt: new Date(Date.UTC(2026, 9, 1, 4, 0, second)).toISOString(),
  } as JournalEntry;
}

const keys = (rows: JournalEntry[]) => rows.map(journalEntryKey);

describe('живая лента журнала', () => {
  test('порядок — первичный ключ по убыванию: время, затем номер строки числом', () => {
    expect(compareJournalEntries(entry(2), entry(1))).toBeLessThan(0);
    expect(compareJournalEntries(entry(1, 8), entry(1, 7))).toBeLessThan(0);
    // 10 > 9 числом, хотя строкой '10' < '9'.
    expect(compareJournalEntries(entry(1, 10), entry(1, 9))).toBeLessThan(0);
    expect(compareJournalEntries(entry(1, 9), entry(1, 10))).toBeGreaterThan(0);
    expect(compareJournalEntries(entry(1), entry(1))).toBe(0);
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

  test('строки одной секунды не теряются и не дублируются', () => {
    const tail = [entry(1, 107)];
    const list = [entry(1, 107), entry(1, 98), entry(0)];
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
    const row = entry(1, 42);
    expect(journalEntryCursor(row)).toBe(`${row.occurredAt}|42`);
  });
});
