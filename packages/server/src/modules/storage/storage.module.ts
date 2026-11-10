import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { OS_SYSTEM_METRICS_SOURCE, SYSTEM_METRICS_SOURCE } from '../system/metrics/system-metrics.source';
import { EventsArchiveJobs } from './events-archive-jobs';
import { EventsArchiveStateController } from './events-archive-state.controller';
import { DEFAULT_EVENTS_AUTO_ARCHIVE_INTERVAL_MS, EVENTS_AUTO_ARCHIVE_INTERVAL_MS, EventsAutoArchive } from './events-auto-archive';
import { STORAGE_CLOCK, SYSTEM_STORAGE_CLOCK } from './storage-clock';
import { DEFAULT_STORAGE_FORECAST_TIMING, STORAGE_FORECAST_TIMING, StorageForecastMonitor } from './storage-forecast-monitor';
import { StorageController } from './storage.controller';
import { StorageFilesRegistry } from './storage-files.registry';
import { StorageSettingsRepository } from './storage-settings.repository';
import { StorageSettingsService } from './storage-settings.service';
import { StorageUsageRepository } from './storage-usage.repository';
import { StorageUsageService } from './storage-usage.service';

// Сроки хранения и занятое место (шаги 232–233, ADR-0047). Хранилища файлов (кадры,
// снимки звонящих, оригиналы PDF) импортируют этот модуль, а не наоборот: Nest
// инициализирует его раньше них, и `current()` в их onModuleInit уже готов. Себя
// для замера они регистрируют в StorageFilesRegistry — обратный импорт был бы циклом.
// SYSTEM_METRICS_SOURCE — тот же statfs, что у мониторинга сервера (SystemModule
// импортировать нельзя: он тянет ReportsModule, а тот — этот модуль).
// Шаг 235: задача переноса журнала в архив и автоархив; сам перенос месяца —
// EventsArchiveMover из EventsModule. TransientEventsPublisher — из глобального SseModule.
// EventsAutoArchive экспортируется для health (`events.archiveFailing`).
// Шаг 242: StorageForecastMonitor — прогноз заполнения карты для health (`disk.fillingSoon/Fast`).
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule, EventsModule],
  controllers: [StorageController, EventsArchiveStateController],
  providers: [
    StorageSettingsRepository,
    StorageSettingsService,
    StorageFilesRegistry,
    StorageUsageRepository,
    StorageUsageService,
    EventsArchiveJobs,
    EventsAutoArchive,
    StorageForecastMonitor,
    { provide: STORAGE_FORECAST_TIMING, useValue: DEFAULT_STORAGE_FORECAST_TIMING },
    { provide: SYSTEM_METRICS_SOURCE, useValue: OS_SYSTEM_METRICS_SOURCE },
    { provide: STORAGE_CLOCK, useValue: SYSTEM_STORAGE_CLOCK },
    { provide: EVENTS_AUTO_ARCHIVE_INTERVAL_MS, useValue: DEFAULT_EVENTS_AUTO_ARCHIVE_INTERVAL_MS },
  ],
  exports: [StorageSettingsService, StorageFilesRegistry, EventsAutoArchive, StorageForecastMonitor],
})
export class StorageModule {}
