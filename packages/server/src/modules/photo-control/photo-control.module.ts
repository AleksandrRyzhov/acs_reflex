import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DepartmentsModule } from '../departments/departments.module';
import { DevicesModule } from '../devices/devices.module';
import { JournalModule } from '../journal/journal.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { TerritoriesModule } from '../territories/territories.module';
import { PersonasModule } from '../personas/personas.module';
import { PhotoControlController } from './photo-control.controller';
import { PhotoControlRepository } from './photo-control.repository';
import { PhotoControlService } from './photo-control.service';

// Photo control: reading only — passages from `events`, frames from the
// passage photo storage, persona photos through PersonaPhotosService. The SSE
// signal `photoControl.passage` is published by device ingestion (DevicesModule).
@Module({
  imports: [AuthModule, PermissionsModule, DevicesModule, DepartmentsModule, PersonasModule, TerritoriesModule, JournalModule],
  controllers: [PhotoControlController],
  providers: [PhotoControlService, PhotoControlRepository],
})
export class PhotoControlModule {}
