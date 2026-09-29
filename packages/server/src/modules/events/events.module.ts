import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { PermissionsModule } from '../permissions/permissions.module';
import {
  ACCESS_EVENTS_RETENTION_DAYS,
  DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_RETENTION_DAYS,
} from './events-partition.constants';
import { EventsPartitionService } from './events-partition.service';
import { JournalController } from './journal.controller';
import { JournalRepository } from './journal.repository';
import { JournalService } from './journal.service';

// AppConfigModule и DatabaseModule не импортируются: оба @Global()
// (см. config.module.ts, database.module.ts) — тот же приём, что и
// у SseModule, который тоже полагается на их глобальность.
// AuthModule — SessionGuard/SessionCacheService для JournalController.
@Module({
  imports: [AuditModule, PermissionsModule, AuthModule],
  controllers: [JournalController],
  providers: [
    EventsPartitionService,
    JournalService,
    JournalRepository,
    {
      provide: EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
      useValue: DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
    },
    {
      provide: EVENTS_RETENTION_DAYS,
      useFactory: (config: AppConfigService) => config.eventsRetentionDays,
      inject: [AppConfigService],
    },
    {
      provide: ACCESS_EVENTS_RETENTION_DAYS,
      useFactory: (config: AppConfigService) => config.accessEventsRetentionDays,
      inject: [AppConfigService],
    },
  ],
  exports: [EventsPartitionService],
})
export class EventsModule {}
