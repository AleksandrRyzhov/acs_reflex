import { Controller, Get, Query } from '@nestjs/common';
import { REPORT_CATALOG, reportQuerySchema, type ReportQueryDto, type ReportResult } from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { ReportsService } from './reports.service';

/**
 * Отчёты (ADR-0029): маршрут на отчёт, а не `GET /reports/:type` — у каждого
 * своё право, и матричный тест прав видит каждый отчёт отдельно. `GET`: отчёт —
 * чтение, открывается в ограниченном режиме лицензии, ссылку можно переслать.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('passages')
  @RequirePermissions(REPORT_CATALOG.passages.permission)
  passages(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('passages', query);
  }
}
