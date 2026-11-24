import type { WorkerTaskTable } from '../common/workers/worker-protocol';
import { REPORT_PDF_TASK, renderReportPdfTask } from '../modules/reports/pdf/report-pdf.task';

/**
 * Задачи фонового потока сервера (ADR-0050): имя → чистая функция «данные → данные».
 * Без Nest, Prisma и сети — в поток уходит уже прочитанное из БД.
 */
export const BACKGROUND_TASKS: WorkerTaskTable = {
  [REPORT_PDF_TASK]: renderReportPdfTask,
};
