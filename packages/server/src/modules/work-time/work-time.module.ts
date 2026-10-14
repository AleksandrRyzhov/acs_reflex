import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { WorkSchedulesController } from './work-schedules.controller';
import { WorkSchedulesRepository } from './work-schedules.repository';
import { WorkSchedulesService } from './work-schedules.service';

// Рабочее время (этап 4, ADR-0031): графики работы — шаг 148.
// AuditModule — WorkSchedulesService пишет workSchedule.* события.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [WorkSchedulesController],
  providers: [WorkSchedulesRepository, WorkSchedulesService],
  exports: [WorkSchedulesService, WorkSchedulesRepository],
})
export class WorkTimeModule {}
