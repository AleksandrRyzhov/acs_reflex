import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { SchedulesController } from './schedules.controller';
import { SchedulesRepository } from './schedules.repository';
import { SchedulesService } from './schedules.service';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — SchedulesService пишет schedule.* события.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [SchedulesController],
  providers: [SchedulesRepository, SchedulesService],
  exports: [SchedulesService, SchedulesRepository],
})
export class SchedulesModule {}
