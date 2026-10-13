import { Module } from '@nestjs/common';
import { REPORT_PDF_MAX_ROWS, REPORT_SCREEN_ROW_LIMIT } from '@reflex/shared';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { PersonasRepository } from '../personas/personas.repository';
import { TerritoriesModule } from '../territories/territories.module';
import { PassagesReport } from './definitions/passages.report';
import { ReportPdfRenderer } from './pdf/report-pdf-renderer';
import { REPORT_PDF_ROW_LIMIT, REPORT_ROW_LIMIT, REPORT_TIME_ZONE } from './report-definition';
import { ReportLimiter } from './report-limiter';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// Отчёты (этап 4, ADR-0029): только чтение журнала и справочников.
// PersonasRepository — провайдером, как у журнала: репозиторий без состояния.
@Module({
  imports: [DepartmentsModule, DevicesModule, TerritoriesModule],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    ReportLimiter,
    ReportPdfRenderer,
    PassagesReport,
    PersonasRepository,
    // Пояс сервера — как в SystemService.
    { provide: REPORT_TIME_ZONE, useFactory: () => Intl.DateTimeFormat().resolvedOptions().timeZone },
    { provide: REPORT_ROW_LIMIT, useValue: REPORT_SCREEN_ROW_LIMIT },
    { provide: REPORT_PDF_ROW_LIMIT, useValue: REPORT_PDF_MAX_ROWS },
  ],
})
export class ReportsModule {}
