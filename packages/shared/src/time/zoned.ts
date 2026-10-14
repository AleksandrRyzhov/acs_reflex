/**
 * Календарь в заданном часовом поясе — без библиотек, через `Intl.DateTimeFormat`
 * (шаг 141). Нужен отчётам: «вчера» и «прошлый месяц» считаются в поясе сервера,
 * а не в UTC и не в поясе Postgres.
 */

const DAY_MS = 86_400_000;

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

/** Форматтер на пояс — создавать его на каждый вызов дорого. */
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Местные дата и время момента в поясе. */
export interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts: Record<string, number> = {};
  for (const part of partsFormatter(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  };
}

/** Смещение пояса от UTC в момент `instant`, мс (Москва — +3 ч). */
function zonedOffsetMs(instant: number, timeZone: string): number {
  const p = zonedParts(new Date(instant), timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(instant / 1000) * 1000;
}

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** Местная дата момента в поясе — 'ГГГГ-ММ-ДД'. */
export function zonedDateString(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Первый момент даты 'ГГГГ-ММ-ДД' в поясе — обычно полночь.
 *
 * Смещение берётся на нужный момент, а не на «сейчас»: в Берлине полночь
 * летнего дня — UTC+2, зимнего — UTC+1. Кандидата два (смещение до и после
 * перехода времени); где переход приходится на саму полночь (полуночи нет —
 * часы с 00:00 прыгают на 01:00), берётся самый ранний момент этой даты.
 */
export function zonedDayStart(date: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(year, month - 1, day);
  const first = wall - zonedOffsetMs(wall, timeZone);
  const second = wall - zonedOffsetMs(first, timeZone);
  const candidates = [first, second].filter((instant) => zonedDateString(new Date(instant), timeZone) === date);
  return new Date(candidates.length > 0 ? Math.min(...candidates) : first);
}

/** Дата 'ГГГГ-ММ-ДД' плюс `days` календарных дней. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** День недели даты: 0 — понедельник … 6 — воскресенье. */
export function isoWeekday(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Дней от `from` до `to` включительно: одна и та же дата — 1. */
export function daysInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** 'ДД.ММ.ГГГГ' из 'ГГГГ-ММ-ДД' — как дата видна оператору. */
export function dateOnlyToDots(date: string): string {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

/** 'ДД.ММ.ГГГГ ЧЧ:ММ:СС' — момент в поясе; одинаково на экране, в PDF и в Telegram. */
export function formatZonedDateTime(instant: Date, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${pad(p.day)}.${pad(p.month)}.${pad(p.year, 4)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/**
 * Момент местного времени «дата + минута суток» в поясе (шаг 153). Минута
 * может выходить за сутки: `-240` — 20:00 предыдущего дня, `1920` — 08:00
 * следующего; так считаются окна смен через полночь.
 *
 * Время — настенное: смена 09:00–18:00 в день перехода на летнее время
 * начинается в 09:00 по часам. Неоднозначное время (осенний час дважды) —
 * более ранний момент; несуществующее (весенний пропуск) — по смещению до
 * перехода, как у `new Date(…)`: 02:30 пропущенного часа — это 03:30.
 */
export function zonedInstant(date: string, minuteOfDay: number, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(year, month - 1, day) + minuteOfDay * 60_000;
  // Смещения за сутки до и после — оба смещения вокруг перехода времени.
  const before = wall - zonedOffsetMs(wall - DAY_MS, timeZone);
  const candidates = [before, wall - zonedOffsetMs(wall, timeZone), wall - zonedOffsetMs(wall + DAY_MS, timeZone)].filter(
    (instant) => instant + zonedOffsetMs(instant, timeZone) === wall,
  );
  return new Date(candidates.length > 0 ? Math.min(...candidates) : before);
}

/** Минута местных суток момента в поясе: 0..1439. */
export function zonedMinuteOfDay(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  return p.hour * 60 + p.minute;
}
