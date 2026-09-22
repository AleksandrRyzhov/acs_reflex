/**
 * Подстановка параметров в шаблон с плейсхолдерами `{имя}`.
 *
 * Общий механизм для каталога ошибок (`formatErrorMessage`) и каталога
 * событий (`formatEventSummary`) — оба хранят русский шаблон рядом с ключом
 * и подставляют в него params одинаковым способом.
 *
 * Плейсхолдер без соответствующего параметра остаётся как есть — это
 * заметно в интерфейсе и указывает на забытый параметр, что лучше
 * молчаливой пустоты в тексте для пользователя.
 */
export function formatTemplate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;

  return template.replace(/\{(\w+)\}/g, (placeholder, key: string) => {
    const value = params[key];
    return value === undefined ? placeholder : String(value);
  });
}
