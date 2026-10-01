import { encodeAccessEventsCursor, type AccessEventEntry } from '@reflex/shared';

/**
 * Живая лента журнала проходов: чистая логика без React.
 *
 * Порядок выдачи сервера — первичный ключ `access_events`
 * `(occurredAt, deviceId, serialNo)` по убыванию (шаг 103). Клиент его не
 * придумывает, а только сливает две уже упорядоченные сервером выборки:
 * догруженный «хвост» новых строк и страницы списка.
 */

/** Ключ строки — первичный ключ `access_events` (шаг 98). */
export function accessEventKey(entry: AccessEventEntry): string {
  return `${entry.deviceId}:${entry.serialNo}:${entry.occurredAt}`;
}

/** Курсор пагинации, указывающий на строку (`cursor` / `after` запроса). */
export function accessEventCursor(entry: AccessEventEntry): string {
  return encodeAccessEventsCursor({ occurredAt: entry.occurredAt, deviceId: entry.deviceId, serialNo: entry.serialNo });
}

/**
 * Сравнение в порядке выдачи: отрицательное — `a` выше (новее) `b`.
 *
 * `occurredAt` — всегда `toISOString()` сервера, одной длины, поэтому
 * сравнивается строкой; `deviceId` — UUID в нижнем регистре, его строковый
 * порядок совпадает с порядком `uuid` в Postgres; `serialNo` — до 3·10⁹, числом.
 */
export function compareAccessEvents(a: AccessEventEntry, b: AccessEventEntry): number {
  if (a.occurredAt !== b.occurredAt) return a.occurredAt > b.occurredAt ? -1 : 1;
  if (a.deviceId !== b.deviceId) return a.deviceId > b.deviceId ? -1 : 1;
  return Number(b.serialNo) - Number(a.serialNo);
}

/**
 * Слияние двух выборок, каждая — новые сверху, без повторов строк.
 *
 * Обычно `newer` целиком выше `older`, и это просто склейка. Слияние, а не
 * склейка, — на случай перечитывания списка (переподключение, `resyncRequired`):
 * его первая страница может оказаться новее хвоста и пересечься с ним.
 */
export function mergeNewestFirst(newer: readonly AccessEventEntry[], older: readonly AccessEventEntry[]): AccessEventEntry[] {
  if (newer.length === 0) return older as AccessEventEntry[];
  if (older.length === 0) return newer as AccessEventEntry[];

  const merged: AccessEventEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: AccessEventEntry) => {
    const key = accessEventKey(entry);
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(entry);
  };

  let i = 0;
  let j = 0;
  while (i < newer.length && j < older.length) {
    if (compareAccessEvents(newer[i]!, older[j]!) <= 0) push(newer[i++]!);
    else push(older[j++]!);
  }
  while (i < newer.length) push(newer[i++]!);
  while (j < older.length) push(older[j++]!);
  return merged;
}

/** Самая новая из строк (каждая выборка — новые сверху, поэтому смотрим только первые). */
export function newestOf(...heads: (AccessEventEntry | undefined)[]): AccessEventEntry | undefined {
  let newest: AccessEventEntry | undefined;
  for (const head of heads) {
    if (head && (!newest || compareAccessEvents(head, newest) < 0)) newest = head;
  }
  return newest;
}
