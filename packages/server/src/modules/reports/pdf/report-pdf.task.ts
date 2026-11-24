import type { ReportResult } from '@reflex/shared';
import type { WorkerTaskResult } from '../../../common/workers/worker-protocol';
import { renderReportPdf, type PdfRenderOptions, type RenderedPdf } from './report-pdf-draw';

/** Имя задачи в таблице потока (`src/workers/tasks.ts`). */
export const REPORT_PDF_TASK = 'reports.pdf';

/** Что уходит в поток (ADR-0050, п. 8): готовый отчёт, подвал и текст QR, пояс сервера. */
export interface ReportPdfTaskInput {
  readonly result: ReportResult;
  readonly options: PdfRenderOptions;
  readonly timeZone: string;
}

/** Сборка PDF в фоновом потоке; байты уходят основному потоку передачей, без копии. */
export async function renderReportPdfTask(input: ReportPdfTaskInput): Promise<WorkerTaskResult<RenderedPdf>> {
  const rendered = await renderReportPdf(input.result, input.options, input.timeZone);
  return { value: rendered, transfer: [rendered.bytes.buffer as ArrayBuffer] };
}
