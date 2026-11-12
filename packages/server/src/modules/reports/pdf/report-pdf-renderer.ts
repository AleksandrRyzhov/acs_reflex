import { Inject, Injectable } from '@nestjs/common';
import { AppException, type ReportResult } from '@reflex/shared';
import { WorkerCanceledError, WorkerMemoryError, WorkerPoolBusyError } from '../../../common/workers/worker-errors';
import { WorkerPool, type WorkerPriority } from '../../../common/workers/worker-pool';
import { REPORT_TIME_ZONE } from '../report-definition';
import type { PdfRenderOptions, RenderedPdf } from './report-pdf-draw';
import { REPORT_PDF_TASK, type ReportPdfTaskInput } from './report-pdf.task';

export type { PdfRenderOptions, RenderedPdf } from './report-pdf-draw';

/** Как поставить сборку в пул фоновых потоков (ADR-0050). */
export interface PdfRunOptions {
  readonly priority: WorkerPriority;
  /** Отмена: браузер ушёл до ответа — поток останавливается. */
  readonly signal?: AbortSignal;
}

/**
 * PDF в пуле фоновых потоков (ADR-0050): сборка — сплошной JS на секунды (табель
 * на 1000 строк — ~4,5 с на ПК, на Pi ~20 с), в основном потоке она остановила бы
 * проходы и кадры домофона. Здесь — постановка в очередь и перевод ошибок пула в
 * коды для оператора; рисование — `renderReportPdf` в потоке.
 */
@Injectable()
export class ReportPdfRenderer {
  constructor(
    @Inject(REPORT_TIME_ZONE) private readonly timeZone: string,
    private readonly pool: WorkerPool,
  ) {}

  async render(result: ReportResult, options: PdfRenderOptions, run: PdfRunOptions): Promise<RenderedPdf> {
    const input: ReportPdfTaskInput = { result, options, timeZone: this.timeZone };
    try {
      return await this.pool.run<RenderedPdf>(REPORT_PDF_TASK, input, run);
    } catch (error) {
      if (error instanceof WorkerPoolBusyError) throw new AppException('reports.busy', undefined, { cause: error });
      if (error instanceof WorkerMemoryError) throw new AppException('reports.tooHeavy', undefined, { cause: error });
      if (error instanceof WorkerCanceledError) throw new AppException('reports.exportCanceled', undefined, { cause: error });
      throw error;
    }
  }
}

