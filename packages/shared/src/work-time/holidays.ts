/**
 * Производственный календарь объекта (шаг 149, ADR-0031, п. 3): праздники,
 * рабочие переносы и предпраздничные дни. Заполняет оператор: переносы года
 * устанавливает постановление — в код зашиты только неизменные даты.
 */

export const HOLIDAY_KINDS = ['holiday', 'workday', 'short'] as const;
/** `holiday` — нерабочий праздник; `workday` — выходной стал рабочим; `short` — предпраздничный. */
export type HolidayKind = (typeof HOLIDAY_KINDS)[number];

/** Год календаря — от и до (`GET /holidays?year=`). */
export const HOLIDAY_YEAR_MIN = 2000;
export const HOLIDAY_YEAR_MAX = 2100;

/** На сколько короче предпраздничный день и короче чего он не бывает (ADR-0031, п. 3). */
export const SHORT_DAY_REDUCTION_MINUTES = 60;
export const SHORT_DAY_MIN_MINUTES = 60;

/** Что календарь говорит о дате — вход `planDay`. */
export interface HolidayInfo {
  /** ГГГГ-ММ-ДД. */
  readonly date: string;
  readonly kind: HolidayKind;
  /** Только у `workday`: по графику какого дня недели работают (1 = Пн … 7 = Вс). */
  readonly replacesWeekday: number | null;
}

/**
 * Неизменные праздники РФ (месяц-день) — кнопка «Добавить фиксированные
 * праздники на год». Названия — `WORK_TIME_MESSAGES.fixedHolidays`.
 */
export const FIXED_RU_HOLIDAYS = [
  '01-01',
  '01-02',
  '01-03',
  '01-04',
  '01-05',
  '01-06',
  '01-07',
  '01-08',
  '02-23',
  '03-08',
  '05-01',
  '05-09',
  '06-12',
  '11-04',
] as const;
export type FixedHolidayMonthDay = (typeof FIXED_RU_HOLIDAYS)[number];

/** Дата фиксированного праздника в году: `2027`, `'05-01'` → `'2027-05-01'`. */
export function fixedHolidayDate(year: number, monthDay: FixedHolidayMonthDay): string {
  return `${String(year).padStart(4, '0')}-${monthDay}`;
}
