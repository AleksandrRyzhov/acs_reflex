import { Module } from '@nestjs/common';
import {
  DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
} from './events-partition.constants';
import { EventsArchiveState } from './events-archive-state';
import { EventsPartitionService } from './events-partition.service';

// Партиции журнала events (шаг 42, ADR-0008). Чтение журнала — JournalModule
// (ADR-0023): ему нужны имена сотрудников, устройств и кадры проходов, а
// DevicesModule сам импортирует этот модуль ради партиций.
// EventsArchiveState — граница архива events_archive (шаг 234, ADR-0047, п. 11):
// приём событий терминала пишет поздние события архивных месяцев в архив.
// DatabaseModule не импортируется: он @Global() (database.module.ts).
@Module({
  providers: [
    EventsPartitionService,
    EventsArchiveState,
    {
      provide: EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
      useValue: DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
    },
  ],
  exports: [EventsPartitionService, EventsArchiveState],
})
export class EventsModule {}
