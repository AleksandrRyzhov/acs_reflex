/** Дата и время в локальном формате — общее для экранов справочников (шаг 45). */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU');
}

/** Дата без времени — тем же локальным форматом. */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU');
}

/**
 * Дата срока доступа 'ГГГГ-ММ-ДД' → 'ДД.ММ.ГГГГ' разбором строки, без `new Date`
 * (см. «Даты без времени» в docs/PATTERNS.md, шаг 58): `new Date('2026-12-31')`
 * разбирается как полночь UTC и в часовых поясах восточнее Гринвича сдвигается
 * на предыдущий день при выводе в локальном времени.
 */
export function formatDateOnly(value: string): string {
  const [year, month, day] = value.split('-');
  return `${day}.${month}.${year}`;
}

/** Время события: сегодня — только время с секундами, раньше — дата и время до минут (фотоконтроль). */
export function formatEventTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString('ru-RU');
  return date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Время до минут: сегодня — «14:32», иначе «17 октября, 14:32» (состояние доставки, шаг 191). */
export function formatShortTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${time}`;
}

/**
 * Граница архива журнала (ADR-0047, п. 11) — `ГГГГ-ММ-01`, начало месяца по UTC — в местном времени:
 * «01.03.2023», а если в поясе экрана это не полночь — «01.03.2023 03:00» (восточнее UTC первые часы
 * месяца ещё в архиве).
 */
export function formatArchiveBoundary(boundary: string): string {
  const date = archiveBoundaryInstant(boundary);
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
  return date.getHours() === 0 && date.getMinutes() === 0 ? day : `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Граница архива `ГГГГ-ММ-01` → момент: полночь UTC первого числа. */
export function archiveBoundaryInstant(boundary: string): Date {
  return new Date(`${boundary}T00:00:00Z`);
}
