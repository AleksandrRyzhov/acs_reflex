import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { EventsModule } from '../events/events.module';
import { IntercomSnapshotsModule } from '../intercom/missed/intercom-snapshots.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { TerritoriesModule } from '../territories/territories.module';
import { PersonasRepository } from '../personas/personas.repository';
import { JournalController } from './journal.controller';
import { JournalRepository } from './journal.repository';
import { JournalService } from './journal.service';

// The single journal (ADR-0023): reading only — the table is written by
// AuditWriter and by device ingestion, its partitions are EventsModule's.
// DevicesModule — device names and passage photos; TerritoriesModule — zone
// names of directions (ADR-0025, п. 8); IntercomSnapshotsModule — caller
// snapshots of missed intercom calls (step 217); DepartmentsModule — names
// and subtrees for the filter. EventsModule — граница архива журнала, по
// которой лента продолжается в events_archive (ADR-0047, п. 18). PersonasRepository as a provider, not by
// importing PersonasModule — the same choice as DevicesModule's: a stateless
// repository, a second instance shares nothing.
@Module({
  imports: [AuthModule, PermissionsModule, DevicesModule, DepartmentsModule, EventsModule, TerritoriesModule, IntercomSnapshotsModule],
  controllers: [JournalController],
  providers: [JournalService, JournalRepository, PersonasRepository],
  // Fresh door alarms for the photo control's red frame (step 198).
  exports: [JournalRepository],
})
export class JournalModule {}
