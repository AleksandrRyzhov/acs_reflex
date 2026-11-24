import { Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res, StreamableFile } from '@nestjs/common';
import {
  REPORT_CATALOG,
  REPORT_MESSAGES,
  formatDocumentNumber,
  reportQuerySchema,
  type ReportQueryDto,
  type ReportResult,
  type ReportType,
} from '@reflex/shared';
import type { Response } from 'express';
import { abandonedBy } from '../../common/http/abandoned-by';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AppConfigService } from '../../config/app-config.service';
import { trustedOriginOf } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { AllowInRestrictedMode } from '../license/allow-in-restricted-mode.decorator';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { ReportDocumentsService } from './documents/report-documents.service';
import { ReportsService } from './reports.service';

/**
 * Отчёты (ADR-0029): маршрут на отчёт, а не `GET /reports/:type` — у каждого
 * своё право, и матричный тест прав видит каждый отчёт отдельно. `GET`: отчёт —
 * чтение, открывается в ограниченном режиме лицензии, ссылку можно переслать.
 *
 * Выгрузка — `POST …/pdf` (шаг 143, ADR-0030): каждый PDF — новый документ с
 * номером и записью в журнале, поэтому не `GET`. Разрешена в ограниченном
 * режиме лицензии — эвакуационный список нужен всегда (п. 8).
 */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly documents: ReportDocumentsService,
    private readonly config: AppConfigService,
  ) {}

  @Get('passages')
  @RequirePermissions(REPORT_CATALOG.passages.permission)
  passages(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('passages', query);
  }

  @Post('passages/pdf')
  @RequirePermissions(REPORT_CATALOG.passages.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  passagesPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('passages', query, request, response);
  }

  @Get('presence')
  @RequirePermissions(REPORT_CATALOG.presence.permission)
  presence(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('presence', query);
  }

  @Post('presence/pdf')
  @RequirePermissions(REPORT_CATALOG.presence.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  presencePdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('presence', query, request, response);
  }

  @Get('evacuation')
  @RequirePermissions(REPORT_CATALOG.evacuation.permission)
  evacuation(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('evacuation', query);
  }

  @Post('evacuation/pdf')
  @RequirePermissions(REPORT_CATALOG.evacuation.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  evacuationPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('evacuation', query, request, response);
  }

  @Get('timesheet')
  @RequirePermissions(REPORT_CATALOG.timesheet.permission)
  timesheet(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('timesheet', query);
  }

  @Post('timesheet/pdf')
  @RequirePermissions(REPORT_CATALOG.timesheet.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  timesheetPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('timesheet', query, request, response);
  }

  @Get('timesheetDays')
  @RequirePermissions(REPORT_CATALOG.timesheetDays.permission)
  timesheetDays(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('timesheetDays', query);
  }

  @Post('timesheetDays/pdf')
  @RequirePermissions(REPORT_CATALOG.timesheetDays.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  timesheetDaysPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('timesheetDays', query, request, response);
  }

  @Get('lateness')
  @RequirePermissions(REPORT_CATALOG.lateness.permission)
  lateness(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('lateness', query);
  }

  @Post('lateness/pdf')
  @RequirePermissions(REPORT_CATALOG.lateness.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  latenessPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('lateness', query, request, response);
  }

  @Get('notArrived')
  @RequirePermissions(REPORT_CATALOG.notArrived.permission)
  notArrived(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('notArrived', query);
  }

  @Post('notArrived/pdf')
  @RequirePermissions(REPORT_CATALOG.notArrived.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  notArrivedPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('notArrived', query, request, response);
  }

  @Get('violations')
  @RequirePermissions(REPORT_CATALOG.violations.permission)
  violations(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('violations', query);
  }

  @Post('violations/pdf')
  @RequirePermissions(REPORT_CATALOG.violations.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  violationsPdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('violations', query, request, response);
  }

  @Get('departmentAttendance')
  @RequirePermissions(REPORT_CATALOG.departmentAttendance.permission)
  departmentAttendance(@Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto): Promise<ReportResult> {
    return this.reports.run('departmentAttendance', query);
  }

  @Post('departmentAttendance/pdf')
  @RequirePermissions(REPORT_CATALOG.departmentAttendance.permission)
  @AllowInRestrictedMode()
  @HttpCode(HttpStatus.OK)
  departmentAttendancePdf(
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.exportPdf('departmentAttendance', query, request, response);
  }

  private async exportPdf(
    type: ReportType,
    query: ReportQueryDto,
    request: AuthenticatedRequest,
    response: Response,
  ): Promise<StreamableFile> {
    const { bytes, number, result } = await this.documents.export(
      type,
      query,
      request.user,
      {
        trustedOrigin: trustedOriginOf(request, this.config.allowedOrigins),
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      },
      'manual',
      // Оператор у экрана; ушёл до ответа — сборка PDF останавливается (ADR-0050, п. 5).
      { priority: 'interactive', signal: abandonedBy(response) },
    );
    const formatted = formatDocumentNumber(number);
    const fileName = REPORT_MESSAGES.pdf.fileName(result.title, result.period);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Document-Number', formatted);
    // ASCII-имя — для старых клиентов, `filename*` — имя по-русски (RFC 6266).
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="report-${formatted}.pdf"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    return new StreamableFile(bytes, { type: 'application/pdf', length: bytes.byteLength });
  }
}
