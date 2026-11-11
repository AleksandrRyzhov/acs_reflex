import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { REPORT_PDF_MAX_ROWS, REPORT_SCREEN_ROW_LIMIT } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { EventsModule } from '../events/events.module';
import { FREE_DISK_SPACE, SYSTEM_FREE_DISK_SPACE } from '../devices/events/passage-photo-storage';
import { PermissionsModule } from '../permissions/permissions.module';
import { PersonasRepository } from '../personas/personas.repository';
import { TerritoriesModule } from '../territories/territories.module';
import { WorkTimeModule } from '../work-time/work-time.module';
import { AttendanceLoader } from './attendance/attendance-loader';
import { DepartmentAttendanceReport } from './definitions/department-attendance.report';
import { EvacuationReport } from './definitions/evacuation.report';
import { LatenessReport } from './definitions/lateness.report';
import { NotArrivedReport } from './definitions/not-arrived.report';
import { PassagesReport } from './definitions/passages.report';
import { PresenceReport } from './definitions/presence.report';
import { TimesheetDaysReport } from './definitions/timesheet-days.report';
import { TimesheetReport } from './definitions/timesheet.report';
import { ViolationsReport } from './definitions/violations.report';
import { ReportDocumentsRepository } from './documents/report-documents.repository';
import { ReportDocumentsService } from './documents/report-documents.service';
import {
  DEFAULT_REPORT_ORIGINAL_SETTINGS,
  REPORT_ORIGINAL_SETTINGS,
  ReportOriginalStore,
} from './documents/report-original-store';
import { REPORT_SIGNER, ReportSigner } from './documents/report-signer';
import { VerifyController } from './documents/verify.controller';
import { QR_FACTORY, createQrMatrix } from './pdf/qr';
import { ReportPdfRenderer } from './pdf/report-pdf-renderer';
import { REPORT_CLOCK, REPORT_PDF_ROW_LIMIT, REPORT_ROW_LIMIT, REPORT_TIME_ZONE, type ReportClock } from './report-definition';
import { ReportLimiter } from './report-limiter';
import { PresenceController } from './presence/presence.controller';
import { PresenceService } from './presence/presence.service';
import { ReportPresetsController } from './presets/report-presets.controller';
import { ReportPresetsRepository } from './presets/report-presets.repository';
import { ReportPresetsService } from './presets/report-presets.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// Отчёты (этап 4, ADR-0029): только чтение журнала и справочников; документы
// PDF и их проверка (ADR-0030); «Мои отчёты» (шаг 147); табель (шаг 154) — расчёт
// рабочего времени из WorkTimeModule. PersonasRepository — провайдером, как у
// журнала: репозиторий без состояния. REPORT_SIGNER экспортируется — публичный
// ключ показывает раздел «Система». EventsArchiveState — граница архива журнала
// для предупреждения «события до … в архиве» (шаг 236, ADR-0047, п. 17).
@Module({
  imports: [AuditModule, DepartmentsModule, DevicesModule, EventsModule, PermissionsModule, StorageModule, TerritoriesModule, WorkTimeModule],
  controllers: [ReportsController, PresenceController, VerifyController, ReportPresetsController],
  providers: [
    ReportsService,
    ReportLimiter,
    ReportPdfRenderer,
    ReportDocumentsService,
    ReportDocumentsRepository,
    // Оригиналы документов по QR (шаг 208, ADR-0041); место на диске — своим токеном,
    // тест «заполняет диск» подменой, как у кадров проходов.
    ReportOriginalStore,
    { provide: REPORT_ORIGINAL_SETTINGS, useValue: DEFAULT_REPORT_ORIGINAL_SETTINGS },
    { provide: FREE_DISK_SPACE, useValue: SYSTEM_FREE_DISK_SPACE },
    PassagesReport,
    PresenceReport,
    EvacuationReport,
    TimesheetReport,
    TimesheetDaysReport,
    LatenessReport,
    NotArrivedReport,
    ViolationsReport,
    DepartmentAttendanceReport,
    AttendanceLoader,
    PresenceService,
    PersonasRepository,
    ReportPresetsService,
    ReportPresetsRepository,
    // Ключ подписи — производный от PIN_MASTER_KEY, как у DeviceSecretCipher (ADR-0030, п. 5).
    {
      provide: REPORT_SIGNER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new ReportSigner(config.pinMasterKey),
    },
    { provide: QR_FACTORY, useValue: createQrMatrix },
    // Пояс сервера — как в SystemService.
    { provide: REPORT_TIME_ZONE, useFactory: () => Intl.DateTimeFormat().resolvedOptions().timeZone },
    { provide: REPORT_CLOCK, useValue: (() => new Date()) satisfies ReportClock },
    { provide: REPORT_ROW_LIMIT, useValue: REPORT_SCREEN_ROW_LIMIT },
    { provide: REPORT_PDF_ROW_LIMIT, useValue: REPORT_PDF_MAX_ROWS },
  ],
  // Рассылка отчётов по расписанию (шаг 166): отчёт, документ, наборы, пояс и часы отчётов.
  exports: [
    REPORT_SIGNER,
    ReportsService,
    ReportDocumentsService,
    ReportPresetsRepository,
    REPORT_TIME_ZONE,
    REPORT_CLOCK,
    // Число людей на объекте, когда эвакуационный список не построился (шаг 168).
    PresenceService,
  ],
})
export class ReportsModule {}
