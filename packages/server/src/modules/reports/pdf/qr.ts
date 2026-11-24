import qrcode from 'qrcode-generator';
import type { QrMatrix } from './report-pdf-draw';

/**
 * QR-код ссылки проверки (шаг 143, ADR-0030, п. 6): автоматическая версия,
 * коррекция `M` — переживает загиб и пятно на бумаге, а модуль ещё крупный
 * для камеры телефона. Текст — ASCII (адрес и номер), байтовый режим.
 * Строится в фоновом потоке, который рисует PDF (ADR-0050, п. 8).
 */
export function createQrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return { size: qr.getModuleCount(), isDark: (row, col) => qr.isDark(row, col) };
}
