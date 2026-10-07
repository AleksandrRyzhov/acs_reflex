import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { TerritoriesController } from './territories.controller';
import { TerritoriesRepository } from './territories.repository';
import { TerritoriesService } from './territories.service';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — TerritoriesService пишет territory.* события.
// TerritoriesRepository экспортируется — имена зон для журнала (шаг 134).
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule],
  controllers: [TerritoriesController],
  providers: [TerritoriesRepository, TerritoriesService],
  exports: [TerritoriesService, TerritoriesRepository],
})
export class TerritoriesModule {}
