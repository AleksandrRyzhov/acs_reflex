import { Controller, Get, Query, Req, Res, StreamableFile } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  reportQuerySchema,
  type ReportQueryDto,
  type ReportResult,
} from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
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

  /**
   * Временная точка входа (шаг 142) — проверить PDF глазами. Шаг 143 заменит её
   * выгрузкой зарегистрированного документа (ADR-0030, п. 4).
   */
  @Get('passages/pdf')
  @RequirePermissions(REPORT_CATALOG.passages.permission)
  async passagesPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const { result, bytes } = await this.reports.pdf('passages', query, request.user.displayName);
    const fileName = REPORT_MESSAGES.pdf.fileName(result.title, result.period);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    // ASCII-имя — для старых клиентов, `filename*` — имя по-русски (RFC 6266).
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    return new StreamableFile(bytes, { type: 'application/pdf', length: bytes.byteLength });
  }
}
