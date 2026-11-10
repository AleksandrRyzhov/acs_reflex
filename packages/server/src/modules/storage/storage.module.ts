import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { StorageController } from './storage.controller';
import { StorageSettingsRepository } from './storage-settings.repository';
import { StorageSettingsService } from './storage-settings.service';

// Сроки хранения (шаг 232, ADR-0047). Хранилища файлов (кадры, снимки звонящих,
// оригиналы PDF) импортируют этот модуль, а не наоборот: Nest инициализирует его
// раньше них, и `current()` в их onModuleInit уже готов.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [StorageController],
  providers: [StorageSettingsRepository, StorageSettingsService],
  exports: [StorageSettingsService],
})
export class StorageModule {}
