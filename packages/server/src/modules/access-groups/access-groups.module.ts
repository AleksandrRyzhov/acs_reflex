import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { DevicesModule } from '../devices/devices.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { SchedulesModule } from '../schedules/schedules.module';
import { AccessGroupsController } from './access-groups.controller';
import { AccessGroupsRepository } from './access-groups.repository';
import { AccessGroupsService } from './access-groups.service';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — AccessGroupsService пишет accessGroup.* события.
// DevicesModule/SchedulesModule — их репозитории нужны для /access-groups/reference.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule, DevicesModule, SchedulesModule],
  controllers: [AccessGroupsController],
  providers: [AccessGroupsRepository, AccessGroupsService],
  exports: [AccessGroupsService, AccessGroupsRepository],
})
export class AccessGroupsModule {}
