/** Дата и время в локальном формате — общее для экранов справочников (шаг 45). */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU');
}

/** Дата без времени — тем же локальным форматом. */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU');
}
