import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { DomainEventsModule } from './common/events/domain-events.module';
import { WorkersModule } from './common/workers/workers.module';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { AccessGroupsModule } from './modules/access-groups/access-groups.module';
import { AccessGuard } from './modules/access/access.guard';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { DepartmentsModule } from './modules/departments/departments.module';
import { DevicesModule } from './modules/devices/devices.module';
import { EventsModule } from './modules/events/events.module';
import { HealthModule } from './modules/health/health.module';
import { IntercomModule } from './modules/intercom/intercom.module';
import { SystemModule } from './modules/system/system.module';
import { JournalModule } from './modules/journal/journal.module';
import { LicenseModule } from './modules/license/license.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { StorageModule } from './modules/storage/storage.module';
import { PersonasModule } from './modules/personas/personas.module';
import { PhotoControlModule } from './modules/photo-control/photo-control.module';
import { PositionsModule } from './modules/positions/positions.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { SseModule } from './modules/sse/sse.module';
import { TerritoriesModule } from './modules/territories/territories.module';
import { UsersModule } from './modules/users/users.module';
import { WorkTimeModule } from './modules/work-time/work-time.module';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    DomainEventsModule,
    WorkersModule,
    LicenseModule,
    AuthModule,
    PermissionsModule,
    UsersModule,
    AuditModule,
    HealthModule,
    SystemModule,
    StorageModule,
    SseModule,
    EventsModule,
    JournalModule,
    DevicesModule,
    PositionsModule,
    DepartmentsModule,
    SchedulesModule,
    AccessGroupsModule,
    TerritoriesModule,
    PersonasModule,
    PhotoControlModule,
    ReportsModule,
    WorkTimeModule,
    NotificationsModule,
    IntercomModule,
  ],
  providers: [
    {
      // Единственный глобальный guard: лицензия → сессия → CSRF → права.
      // Маршрут без объявленного доступа закрыт (modules/access/access.guard.ts).
      provide: APP_GUARD,
      useClass: AccessGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
})
export class AppModule {}
