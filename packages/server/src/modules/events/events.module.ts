import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import {
  DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
  EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
} from './events-partition.constants';
import { DEFAULT_EVENTS_ARCHIVE_MOVE_OPTIONS, EVENTS_ARCHIVE_MOVE_OPTIONS, EventsArchiveMover } from './events-archive-mover';
import { EventsArchiveState } from './events-archive-state';
import { EventsPartitionService } from './events-partition.service';

// Партиции журнала events (шаг 42, ADR-0008). Чтение журнала — JournalModule
// (ADR-0023): ему нужны имена сотрудников, устройств и кадры проходов, а
// DevicesModule сам импортирует этот модуль ради партиций.
// EventsArchiveState — граница архива events_archive (шаг 234, ADR-0047, п. 11):
// приём событий терминала пишет поздние события архивных месяцев в архив.
// EventsArchiveMover — перенос месяца между events и events_archive (шаг 235);
// задачу переноса и автоархив ведёт StorageModule.
// DatabaseModule не импортируется: он @Global() (database.module.ts).
@Module({
  imports: [AuditModule],
  providers: [
    EventsPartitionService,
    EventsArchiveState,
    EventsArchiveMover,
    {
      provide: EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
      useValue: DEFAULT_EVENTS_PARTITION_MAINTENANCE_INTERVAL_MS,
    },
    { provide: EVENTS_ARCHIVE_MOVE_OPTIONS, useValue: DEFAULT_EVENTS_ARCHIVE_MOVE_OPTIONS },
  ],
  exports: [EventsPartitionService, EventsArchiveState, EventsArchiveMover],
})
export class EventsModule {}
