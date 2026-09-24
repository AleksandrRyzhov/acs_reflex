/**
 * Дата срока доступа — единственное место, где строка 'ГГГГ-ММ-ДД' превращается
 * в `Date` (для Prisma `@db.Date`) и обратно.
 *
 * Вне этого файла дата срока — только строка. Один раз пропустить значение
 * через `toLocaleDateString`/`getDate()` (местное время) или `new Date(y, m, d)`
 * (разбор строки как местной даты) — и дата сдвигается на сутки в одном
 * часовом поясе в одну сторону, в другом — в другую. Оба направления здесь
 * работают в UTC, поэтому результат не зависит от часового пояса сервера.
 */

/** 'ГГГГ-ММ-ДД' → Date в полночь UTC — ровно то, что Prisma пишет в колонку @db.Date. */
export function toDbDate(value: string): Date;
export function toDbDate(value: string | null): Date | null;
export function toDbDate(value: string | null): Date | null {
  if (value === null) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

/** Date из колонки @db.Date → 'ГГГГ-ММ-ДД'. */
export function fromDbDate(value: Date | null): string | null {
  if (value === null) return null;
  return value.toISOString().slice(0, 10);
}
