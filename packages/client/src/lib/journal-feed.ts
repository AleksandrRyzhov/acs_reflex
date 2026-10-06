import { encodeJournalCursor, type JournalEntry } from '@reflex/shared';

/**
 * Живая лента журнала: чистая логика без React.
 *
 * Порядок выдачи сервера — первичный ключ `events` `(occurredAt, id)` по
 * убыванию (ADR-0023, п. 4). Клиент его не придумывает, а только сливает две
 * уже упорядоченные сервером выборки: догруженный «хвост» новых строк и
 * страницы списка.
 */

/** Ключ строки — номер строки журнала, он уникален. */
export function journalEntryKey(entry: JournalEntry): string {
  return entry.id;
}

/** Курсор пагинации, указывающий на строку (`cursor` / `after` запроса). */
export function journalEntryCursor(entry: JournalEntry): string {
  return encodeJournalCursor({ occurredAt: entry.occurredAt, id: entry.id });
}

/**
 * Сравнение в порядке выдачи: отрицательное — `a` выше (новее) `b`.
 *
 * `occurredAt` — всегда `toISOString()` сервера, одной длины, поэтому
 * сравнивается строкой; `id` — BIGINT десятичной строкой: длиннее — больше,
 * при равной длине строковый порядок совпадает с числовым.
 */
export function compareJournalEntries(a: JournalEntry, b: JournalEntry): number {
  if (a.occurredAt !== b.occurredAt) return a.occurredAt > b.occurredAt ? -1 : 1;
  if (a.id.length !== b.id.length) return b.id.length - a.id.length;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

/**
 * Слияние двух выборок, каждая — новые сверху, без повторов строк.
 *
 * Обычно `newer` целиком выше `older`, и это просто склейка. Слияние, а не
 * склейка, — на случай перечитывания списка (переподключение, `resyncRequired`):
 * его первая страница может оказаться новее хвоста и пересечься с ним.
 */
export function mergeNewestFirst(newer: readonly JournalEntry[], older: readonly JournalEntry[]): JournalEntry[] {
  if (newer.length === 0) return older as JournalEntry[];
  if (older.length === 0) return newer as JournalEntry[];

  const merged: JournalEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: JournalEntry) => {
    const key = journalEntryKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(entry);
  };

  let i = 0;
  let j = 0;
  while (i < newer.length && j < older.length) {
    if (compareJournalEntries(newer[i]!, older[j]!) <= 0) push(newer[i++]!);
    else push(older[j++]!);
  }
  while (i < newer.length) push(newer[i++]!);
  while (j < older.length) push(older[j++]!);
  return merged;
}

/** Самая новая из строк (каждая выборка — новые сверху, поэтому смотрим только первые). */
export function newestOf(...heads: (JournalEntry | undefined)[]): JournalEntry | undefined {
  let newest: JournalEntry | undefined;
  for (const head of heads) {
    if (head && (!newest || compareJournalEntries(head, newest) < 0)) newest = head;
  }
  return newest;
}
