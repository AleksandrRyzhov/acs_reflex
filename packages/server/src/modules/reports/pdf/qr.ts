import qrcode from 'qrcode-generator';
import type { QrMatrix } from './report-pdf-renderer';

/** DI-токен фабрики QR: тест подменяет её и смотрит, какой текст ушёл в код. */
export const QR_FACTORY = Symbol('QR_FACTORY');

/** Текст → матрица QR-кода для рендерера. */
export type QrFactory = (text: string) => QrMatrix;

/**
 * QR-код ссылки проверки (шаг 143, ADR-0030, п. 6): автоматическая версия,
 * коррекция `M` — переживает загиб и пятно на бумаге, а модуль ещё крупный
 * для камеры телефона. Текст — ASCII (адрес и номер), байтовый режим.
 */
export const createQrMatrix: QrFactory = (text) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return { size: qr.getModuleCount(), isDark: (row, col) => qr.isDark(row, col) };
};
