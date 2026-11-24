/** Подстановки, склонения и форматирование для словаря — экспортируются из `ui/index.ts`. */

import type { BulkCondition } from '../../schemas/persona-bulk';
import type { ValidityStatus } from '../../personas/validity';

/**
 * Условие отбора для расшифровки (шаг 77): имена из справочника — в кавычках,
 * «без должности» и статусы срока — словами, без кавычек.
 */
export interface BulkConditionText {
  field: BulkCondition['field'];
  negate: boolean;
  names: readonly string[];
  withoutPosition?: boolean;
  statuses?: readonly ValidityStatus[];
  withDescendants?: boolean;
}

/**
 * Склоняет слово «день» по числу: 1 день, 2 дня, 5 дней.
 *
 * Нужно для баннера grace-периода — «Система работает ещё 3 дней»
 * выглядит как недоделка, а срок здесь читает заказчик.
 */
export function pluralizeDays(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дней';
  if (last === 1) return 'день';
  if (last >= 2 && last <= 4) return 'дня';
  return 'дней';
}

/** «месяц» по числу: 1 месяц, 3 месяца, 36 месяцев (автоархив, шаг 232). */
export function pluralizeMonths(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'месяцев';
  if (last === 1) return 'месяц';
  if (last >= 2 && last <= 4) return 'месяца';
  return 'месяцев';
}

/** «файл» по числу: 1 файл, 2 файла, 5 файлов (итог удаления по сроку, шаг 233). */
export function pluralizeFiles(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'файлов';
  if (last === 1) return 'файл';
  if (last >= 2 && last <= 4) return 'файла';
  return 'файлов';
}

/** «календарный» по числу: 1 календарный день, 2 календарных дня, 5 календарных дней. */
export function pluralizeCalendar(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'календарный' : 'календарных';
}

/** «дня» / «дней» после «не больше», «длиннее»: 1 дня, 2 дней, 93 дней (родительный падеж). */
export function pluralizeDaysGenitive(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'дня' : 'дней';
}

/**
 * Склоняет слово «сотрудник» по числу: 1 сотрудник, 2 сотрудника, 5 сотрудников.
 * По образцу pluralizeDays — нужно строке «Найдено: N …» над списком (шаг 60).
 */
export function pluralizeEmployees(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'сотрудников';
  if (last === 1) return 'сотрудник';
  if (last >= 2 && last <= 4) return 'сотрудника';
  return 'сотрудников';
}

/** Склоняет слово «дверь» по числу (винительный падеж): через 1 дверь, 2 двери, 5 дверей. */
export function pluralizeDoors(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дверей';
  if (last === 1) return 'дверь';
  if (last >= 2 && last <= 4) return 'двери';
  return 'дверей';
}

/** Склоняет слово «минута» по числу (винительный падеж): на 1 минуту, 2 минуты, 5 минут. */
export function pluralizeMinutes(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'минут';
  if (last === 1) return 'минуту';
  if (last >= 2 && last <= 4) return 'минуты';
  return 'минут';
}

/**
 * Сколько человек внутри (табло «Кто на объекте», шаг 146): «5 ч 12 мин»,
 * «2 дня 3 ч», «меньше минуты» — два старших разряда, как у простоя.
 */
export function insideFor(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  if (total < 1) return 'меньше минуты';
  const days = Math.floor(total / 1_440);
  const hours = Math.floor((total % 1_440) / 60);
  const rest = total % 60;

  // Соседние разряды: «2 дня 5 мин» без часов читалось бы как опечатка.
  const parts =
    days > 0
      ? [`${days} ${pluralizeDays(days)}`, hours > 0 ? `${hours} ч` : '']
      : [hours > 0 ? `${hours} ч` : '', rest > 0 ? `${rest} мин` : ''];
  return parts.filter(Boolean).join(' ');
}

const BYTE_UNITS = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] as const;
const BIT_RATE_UNITS = ['бит/с', 'кбит/с', 'Мбит/с', 'Гбит/с'] as const;

/** Объём в двоичных единицах (как у `free -h`): меньше десяти — с десятыми, «3,7 ГБ», «512 МБ». */
export function formatBytes(bytes: number): string {
  return scaled(bytes, 1024, BYTE_UNITS);
}

/** Скорость сети в десятичных единицах, как у канала: «94 Мбит/с», «1,2 кбит/с». */
export function formatBitsPerSecond(bitsPerSecond: number): string {
  return scaled(bitsPerSecond, 1000, BIT_RATE_UNITS);
}

function scaled(value: number, base: number, units: readonly string[]): string {
  let unit = 0;
  while (Math.abs(value) >= base && unit < units.length - 1) {
    value /= base;
    unit += 1;
  }
  const digits = unit > 0 && Math.abs(value) < 10 ? 1 : 0;
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: digits })} ${units[unit]}`;
}

/** Склоняет слово «перемещение» по числу: 1 перемещение, 2 перемещения, 5 перемещений. */
export function pluralizeMoves(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'перемещений';
  if (last === 1) return 'перемещение';
  if (last >= 2 && last <= 4) return 'перемещения';
  return 'перемещений';
}

/** Текст баннера о частичной замене оборудования. */
export function hardwareGraceMessage(daysLeft: number): string {
  return (
    `Система работает ещё ${daysLeft} ${pluralizeDays(daysLeft)}. ` +
    'Обратитесь к поставщику за новым лицензионным ключом.'
  );
}

/** Приветствие на стартовой странице. */
export function welcomeMessage(displayName: string): string {
  return `Добро пожаловать, ${displayName}!`;
}

/**
 * Длительность простоя для журнала: «40 с», «5 мин», «2 ч 5 мин», «3 дня 4 ч».
 * Два старших разряда: «связи не было 2 ч 5 мин 12 с» — лишняя точность.
 * Подставляется в шаблон `device.connectionRestored` ({downtime}, шаг 94).
 */
/**
 * Оценка длительности «около …»: секунды, пока их меньше минуты, дальше —
 * минуты (к ближайшей) и часы, без секунд. Лица при принятии — по 1 с
 * на человека (шаг 226), поэтому «90 с» читается как «2 мин».
 */
export function formatDurationApprox(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} с`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} ч ${rest} мин` : `${hours} ч`;
}

export function formatDowntime(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${pluralizeDays(days)}`);
  if (hours > 0) parts.push(`${hours} ч`);
  if (minutes > 0) parts.push(`${minutes} мин`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} с`);
  return parts.slice(0, 2).join(' ');
}

/** Смещение пояса: 180 → «UTC+03:00», −300 → «UTC−05:00». */
export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${offsetMinutes < 0 ? '−' : '+'}${hh}:${mm}`;
}

/**
 * Момент по часам с данным смещением: «29.09.2026 14:03:12 (UTC+03:00)».
 * Не зависит от пояса того, кто форматирует: сервер подставляет так своё время
 * в журнал (`system.clockConfirmed`), и читатель видит его без пересчёта.
 */
export function formatClockMoment(ms: number, offsetMinutes: number): string {
  const shifted = new Date(Math.floor(ms / 1000) * 1000 + offsetMinutes * 60_000);
  const p = (value: number) => String(value).padStart(2, '0');
  return (
    `${p(shifted.getUTCDate())}.${p(shifted.getUTCMonth() + 1)}.${shifted.getUTCFullYear()} ` +
    `${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}:${p(shifted.getUTCSeconds())} ` +
    `(${formatUtcOffsetLabel(offsetMinutes)})`
  );
}

/** Расхождение часов терминала (шаг 97): «спешат на 10 мин 5 с», «отстают на 2 с», «меньше секунды». */
export function formatClockSkew(skewMs: number): string {
  if (Math.abs(skewMs) < 1000) return 'меньше секунды';
  return `${skewMs > 0 ? 'спешат' : 'отстают'} на ${formatDowntime(Math.abs(skewMs))}`;
}

/** {drift} шаблона `device.clockCorrected`: «10 мин 5 с (спешили)». */
export function formatClockCorrection(skewMs: number): string {
  return `${formatDowntime(Math.abs(skewMs))} (${skewMs > 0 ? 'спешили' : 'отставали'})`;
}

/** Баннер «похоже, неверно время сервера»: медиана расхождения терминалов. */
export function serverClockSuspectMessage(medianSkewMs: number): string {
  return (
    `Часы терминалов в среднем ${formatClockSkew(medianSkewMs)} относительно сервера. ` +
    'Скорее всего, неверно время сервера — проверьте его.'
  );
}

/** Вопрос в подтверждении «время верное». */
export function confirmServerClockMessage(serverTime: string): string {
  return (
    `Сейчас на сервере ${serverTime}. Подтвердите, только если это время верное: ` +
    'сервер выставит его всем терминалам, а от времени терминала зависят расписания доступа и время проходов в журнале.'
  );
}
