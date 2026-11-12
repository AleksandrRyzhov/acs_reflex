/**
 * Код производителя строки журнала для диагностики (ADR-0049, п. 6): подсказка
 * у строки журнала и название неизвестного вида («Событие устройства 0x5/0x99»).
 *
 * Единственное место вне драйвера и приёма, где читаются сырые колонки
 * `major`/`minor` (тест-сторож `vendor-codes-boundary.spec.ts`): смысл событию
 * придаёт вид (`kind`), код только показывается. `null` — кода у строки нет.
 */
export function rawEventCode(row: { readonly major: number | null; readonly minor: number | null }): string | null {
  if (row.major === null || row.minor === null) return null;
  return `0x${row.major.toString(16)}/0x${row.minor.toString(16)}`;
}
