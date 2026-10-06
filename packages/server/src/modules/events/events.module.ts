import { Module } from '@nestjs/common';
import {
  DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
} from './events-partition.constants';
import { EventsPartitionService } from './events-partition.service';

// Партиции журнала events (шаг 42, ADR-0008). Чтение журнала — JournalModule
// (ADR-0023): ему нужны имена сотрудников, устройств и кадры проходов, а
// DevicesModule сам импортирует этот модуль ради партиций.
// DatabaseModule не импортируется: он @Global() (database.module.ts).
@Module({
  providers: [
    EventsPartitionService,
    {
      provide: EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
      useValue: DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
    },
  ],
  exports: [EventsPartitionService],
})
export class EventsModule {}
