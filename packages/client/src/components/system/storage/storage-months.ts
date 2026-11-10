import {
  addArchiveMonths,
  archiveMonthOf,
  type ArchiveJob,
  type ArchiveStartDto,
  type RestoreStartDto,
  type StorageEventsMonth,
  type StorageOverview,
} from '@reflex/shared';

/**
 * Месяцы журнала для окон переноса и возврата (шаг 238, ADR-0047, п. 11–12).
 * Месяц — `ГГГГ-ММ` по UTC, как партиции и проверки сервера.
 *
 * В окне выбирается **последний** переносимый месяц («перенести всё до
 * февраля 2023» — февраль тоже уходит) и **первый** возвращаемый («вернуть с
 * марта 2022» — март тоже возвращается): итог под выбором называет месяцы
 * точно. Сервер же ждёт `before` — первый месяц, который **остаётся**.
 */

/** Текущий месяц по UTC — тот же, что у проверок сервера. */
export function currentArchiveMonth(now: Date = new Date()): string {
  return archiveMonthOf(now);
}

/**
 * Месяцы оперативного журнала, которые можно перенести: все, кроме текущего
 * и прошлого (на них табель, туда догружаются события после обрыва).
 */
export function archivableMonths(overview: StorageOverview, now: Date = new Date()): StorageEventsMonth[] {
  const latest = addArchiveMonths(currentArchiveMonth(now), -2);
  return overview.database.events.months.filter((item) => item.month <= latest);
}

/** Первый месяц, который автоархив оставит в журнале при сроке `afterMonths`. */
export function autoArchiveBoundary(afterMonths: number, now: Date = new Date()): string {
  return addArchiveMonths(currentArchiveMonth(now), -afterMonths);
}

/**
 * Месяцы архива, которые можно вернуть. При включённом автоархиве — не старше
 * его сохранённого срока: следующей ночью такие ушли бы обратно.
 */
export function restorableMonths(overview: StorageOverview, now: Date = new Date()): StorageEventsMonth[] {
  const months = overview.database.archive?.months ?? [];
  const afterMonths = overview.settings.eventsArchiveAfterMonths;
  if (afterMonths === null) return months;
  const boundary = autoArchiveBoundary(afterMonths, now);
  return months.filter((item) => item.month >= boundary);
}

/** Месяцы, которые унесёт «перенести всё до `upTo`» (включая его). */
export function archiveSelection(months: readonly StorageEventsMonth[], upTo: string): StorageEventsMonth[] {
  return months.filter((item) => item.month <= upTo);
}

/** Месяцы, которые вернёт «вернуть с `from`» (включая его). */
export function restoreSelection(months: readonly StorageEventsMonth[], from: string): StorageEventsMonth[] {
  return months.filter((item) => item.month >= from);
}

export function sumRows(months: readonly StorageEventsMonth[]): number {
  return months.reduce((sum, item) => sum + item.estimatedRows, 0);
}

/** Тело `POST /storage/events-archive/archive`: «до `upTo` включительно» → `before` = следующий месяц. */
export function archiveRequest(upTo: string): ArchiveStartDto {
  return { before: addArchiveMonths(upTo, 1) };
}

/** Тело того же запроса, что запустил задачу, — для «Повторить» после сбоя. */
export function retryRequest(job: ArchiveJob): { kind: 'archive'; dto: ArchiveStartDto } | { kind: 'restore'; dto: RestoreStartDto } | null {
  const last = job.months.at(-1);
  if (last === undefined) return null;
  // Архив идёт от старых к новым, возврат — от новых к старым: последний месяц задачи — её граница.
  return job.kind === 'archive' ? { kind: 'archive', dto: archiveRequest(last) } : { kind: 'restore', dto: { from: last } };
}

/** Месяц `ГГГГ-ММ` ↔ значение `MonthPickerInput` (`ГГГГ-ММ-ДД`). */
export function monthToPickerValue(month: string): string {
  return `${month}-01`;
}

export function pickerValueToMonth(value: string): string {
  return value.slice(0, 7);
}
