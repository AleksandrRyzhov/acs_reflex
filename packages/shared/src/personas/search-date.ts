/**
 * Период поиска по дате: день `ДД.ММ.ГГГГ`, месяц `ММ.ГГГГ` или год `ГГГГ`.
 * `from` включительно, `to` — первый день после периода; обе даты —
 * местные календарные (год, месяц 1–12, день), без часового пояса:
 * в момент времени их переводит сервер по своему поясу, как и срок доступа.
 *
 * `null` — строка не дата (в том числе недописанная «03.1»): клиент такой
 * поиск не отправляет, сервер на него отвечает пустой выдачей.
 */
export interface SearchDateRange {
  from: CalendarDate;
  to: CalendarDate;
}

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export function parseSearchDate(raw: string): SearchDateRange | null {
  const value = raw.trim();

  const day = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  if (day) {
    const date = { year: Number(day[3]), month: Number(day[2]), day: Number(day[1]) };
    if (!isValidDate(date)) return null;
    return { from: date, to: nextDay(date) };
  }

  const month = /^(\d{1,2})\.(\d{4})$/.exec(value);
  if (month) {
    const from = { year: Number(month[2]), month: Number(month[1]), day: 1 };
    if (!isValidDate(from)) return null;
    const to = from.month === 12 ? { year: from.year + 1, month: 1, day: 1 } : { ...from, month: from.month + 1 };
    return { from, to };
  }

  const year = /^(\d{4})$/.exec(value);
  if (year) {
    const from = { year: Number(year[1]), month: 1, day: 1 };
    if (!isValidDate(from)) return null;
    return { from, to: { year: from.year + 1, month: 1, day: 1 } };
  }

  return null;
}

function isValidDate({ year, month, day }: CalendarDate): boolean {
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function nextDay(date: CalendarDate): CalendarDate {
  if (date.day < daysInMonth(date.year, date.month)) return { ...date, day: date.day + 1 };
  if (date.month < 12) return { year: date.year, month: date.month + 1, day: 1 };
  return { year: date.year + 1, month: 1, day: 1 };
}
