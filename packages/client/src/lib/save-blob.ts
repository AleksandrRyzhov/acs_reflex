/** Ссылка-объект живёт, пока браузер не начал сохранение; потом память освобождается. */
const REVOKE_DELAY_MS = 1_000;

/**
 * Сохранить файл из ответа API под именем: выгрузка PDF (шаг 144), оригинал
 * документа на странице проверки (шаг 209). На телефоне файл открывается
 * встроенным просмотрщиком после загрузки.
 */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
