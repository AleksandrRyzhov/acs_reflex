/** Закрытые помощники, нужные нескольким файлам словаря. Из `ui/index.ts` не экспортируются. */

/** «Снаружи» — не зона, а `NULL` (ADR-0025, п. 1). */
export const OUTSIDE = 'Снаружи';

/** Склонение по числу: формы для 1, 2–4 и 5+ («день», «дня», «дней»). */
export function pluralForm(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}
