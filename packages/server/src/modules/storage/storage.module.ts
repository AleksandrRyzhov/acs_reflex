import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { OS_SYSTEM_METRICS_SOURCE, SYSTEM_METRICS_SOURCE } from '../system/metrics/system-metrics.source';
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
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [StorageController],
  providers: [
    StorageSettingsRepository,
    StorageSettingsService,
    StorageFilesRegistry,
    StorageUsageRepository,
    StorageUsageService,
    { provide: SYSTEM_METRICS_SOURCE, useValue: OS_SYSTEM_METRICS_SOURCE },
  ],
  exports: [StorageSettingsService, StorageFilesRegistry],
})
export class StorageModule {}
