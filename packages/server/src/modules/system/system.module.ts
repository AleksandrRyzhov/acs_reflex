import { Module } from '@nestjs/common';
import { BackupStatusService } from './backup-status.service';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';

// LicenseModule — глобальный: LicenseService доступен без импорта.
// BackupStatusService — и для health (HealthModule импортирует этот модуль).
@Module({
  controllers: [SystemController],
  providers: [SystemService, BackupStatusService],
  exports: [BackupStatusService],
})
export class SystemModule {}
