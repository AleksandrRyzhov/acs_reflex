/**
 * Назначение графиков работы с даты (шаг 150, ADR-0031, п. 4): какой график
 * действует у сотрудника на дату. Одна функция на сервер (табель, назначения)
 * и клиент — правило не должно считаться в двух местах по-разному.
 */

import { addDays } from '../time/zoned';

export interface DatedAssignment {
  /** ГГГГ-ММ-ДД — с этой даты строка действует. */
  readonly validFrom: string;
  /** У сотрудника `null` — «как у подразделения». */
  readonly workScheduleId: string | null;
}

export type ScheduleSource = 'persona' | 'department' | 'none';

export interface ScheduleOnDate {
  readonly workScheduleId: string | null;
  readonly source: ScheduleSource;
  /** Только у `department`: номер подразделения в `departmentChain` (0 — своё). */
  readonly departmentIndex?: number;
}

/**
 * Persona's row with the latest validFrom ≤ date wins (null = «as the department»);
 * then the nearest department up the tree that has a row ≤ date; then no schedule.
 * `departmentChain` — the persona's current department first, then its ancestors up to the root.
 */
export function scheduleOnDate(
  date: string,
  personaRows: readonly DatedAssignment[],
  departmentChain: readonly (readonly DatedAssignment[])[],
): ScheduleOnDate {
  const own = latestOnDate(date, personaRows);
  if (own?.workScheduleId) return { workScheduleId: own.workScheduleId, source: 'persona' };

  for (let index = 0; index < departmentChain.length; index++) {
    const row = latestOnDate(date, departmentChain[index]!);
    if (row?.workScheduleId) return { workScheduleId: row.workScheduleId, source: 'department', departmentIndex: index };
  }
  return { workScheduleId: null, source: 'none' };
}

/** Строка с наибольшей `validFrom ≤ date`; порядок строк любой. Даты ГГГГ-ММ-ДД сравниваются строкой. */
function latestOnDate(date: string, rows: readonly DatedAssignment[]): DatedAssignment | undefined {
  let latest: DatedAssignment | undefined;
  for (const row of rows) {
    if (row.validFrom <= date && (!latest || row.validFrom > latest.validFrom)) latest = row;
  }
  return latest;
}

/**
 * Самая ранняя дата, с которой можно назначить график: первое число текущего
 * месяца. Закрытые месяцы табеля задним числом не переписываются (ADR-0031, п. 4).
 */
export function firstOpenAssignmentDate(today: string): string {
  return `${today.slice(0, 8)}01`;
}

/** Удалить можно только назначение, которое ещё не вступило: `validFrom` позже сегодня. */
export function isAssignmentPending(validFrom: string, today: string): boolean {
  return validFrom > today;
}

/** Даты периода включительно: `'2026-10-30'..'2026-11-01'` → три даты. */
export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}
