import { Module } from '@nestjs/common';
import { REPORT_PDF_MAX_ROWS, REPORT_SCREEN_ROW_LIMIT } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { PersonasRepository } from '../personas/personas.repository';
import { TerritoriesModule } from '../territories/territories.module';
import { EvacuationReport } from './definitions/evacuation.report';
import { PassagesReport } from './definitions/passages.report';
import { PresenceReport } from './definitions/presence.report';
import { ReportDocumentsRepository } from './documents/report-documents.repository';
import { ReportDocumentsService } from './documents/report-documents.service';
import { REPORT_SIGNER, ReportSigner } from './documents/report-signer';
import { VerifyController } from './documents/verify.controller';
import { QR_FACTORY, createQrMatrix } from './pdf/qr';
import { ReportPdfRenderer } from './pdf/report-pdf-renderer';
import { REPORT_PDF_ROW_LIMIT, REPORT_ROW_LIMIT, REPORT_TIME_ZONE } from './report-definition';
import { ReportLimiter } from './report-limiter';
import { PresenceController } from './presence/presence.controller';
import { PresenceService } from './presence/presence.service';
import { ReportPresetsController } from './presets/report-presets.controller';
import { ReportPresetsRepository } from './presets/report-presets.repository';
import {
  REPORT_PRESET_PERMISSIONS,
  ReportPresetsService,
  reportPresetPermissionsFromCatalog,
} from './presets/report-presets.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// Отчёты (этап 4, ADR-0029): только чтение журнала и справочников; документы
// PDF и их проверка (ADR-0030); «Мои отчёты» (шаг 147). PersonasRepository — провайдером, как у
// журнала: репозиторий без состояния. REPORT_SIGNER экспортируется — публичный
// ключ показывает раздел «Система».
@Module({
  imports: [AuditModule, DepartmentsModule, DevicesModule, PermissionsModule, TerritoriesModule],
  controllers: [ReportsController, PresenceController, VerifyController, ReportPresetsController],
  providers: [
    ReportsService,
    ReportLimiter,
    ReportPdfRenderer,
    ReportDocumentsService,
    ReportDocumentsRepository,
    PassagesReport,
    PresenceReport,
    EvacuationReport,
    PresenceService,
    PersonasRepository,
    ReportPresetsService,
    ReportPresetsRepository,
    // Право на отчёт каждого типа — из каталога; токен — ради теста права (шаг 147).
    { provide: REPORT_PRESET_PERMISSIONS, useFactory: reportPresetPermissionsFromCatalog },
    // Ключ подписи — производный от PIN_MASTER_KEY, как у DeviceSecretCipher (ADR-0030, п. 5).
    {
      provide: REPORT_SIGNER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new ReportSigner(config.pinMasterKey),
    },
    { provide: QR_FACTORY, useValue: createQrMatrix },
    // Пояс сервера — как в SystemService.
    { provide: REPORT_TIME_ZONE, useFactory: () => Intl.DateTimeFormat().resolvedOptions().timeZone },
    { provide: REPORT_ROW_LIMIT, useValue: REPORT_SCREEN_ROW_LIMIT },
    { provide: REPORT_PDF_ROW_LIMIT, useValue: REPORT_PDF_MAX_ROWS },
  ],
  exports: [REPORT_SIGNER],
})
export class ReportsModule {}
