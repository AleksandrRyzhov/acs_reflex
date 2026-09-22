import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import {
  DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_RETENTION_DAYS,
} from './events-partition.constants';
import { EventsPartitionService } from './events-partition.service';

// AppConfigModule и DatabaseModule не импортируются: оба @Global()
// (см. config.module.ts, database.module.ts) — тот же приём, что и
// у SseModule, который тоже полагается на их глобальность.
@Module({
  imports: [AuditModule],
  providers: [
    EventsPartitionService,
    {
      provide: EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
      useValue: DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
    },
    {
      provide: EVENTS_RETENTION_DAYS,
      useFactory: (config: AppConfigService) => config.eventsRetentionDays,
      inject: [AppConfigService],
    },
  ],
  exports: [EventsPartitionService],
})
export class EventsModule {}
