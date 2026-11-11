import { Module } from '@nestjs/common';
import { StorageModule } from '../../storage/storage.module';
import { DevicesModule } from '../../devices/devices.module';
import { IntercomMissedCallsRepository } from './intercom-missed-calls.repository';
import {
  DEFAULT_INTERCOM_SNAPSHOT_SETTINGS,
  INTERCOM_SNAPSHOT_SETTINGS,
  IntercomSnapshotStore,
} from './intercom-snapshot-store';

// Пропущенные вызовы и их снимки (шаг 217): хранилище одно на процесс — его
// уборку по таймеру не надо заводить дважды. Отдельным модулем, чтобы журнал
// давал ссылку на снимок, не втягивая всю домофонию. DevicesModule — место на диске.
@Module({
  imports: [DevicesModule, StorageModule],
  providers: [
    IntercomSnapshotStore,
    IntercomMissedCallsRepository,
    { provide: INTERCOM_SNAPSHOT_SETTINGS, useValue: DEFAULT_INTERCOM_SNAPSHOT_SETTINGS },
  ],
  exports: [IntercomSnapshotStore, IntercomMissedCallsRepository, INTERCOM_SNAPSHOT_SETTINGS],
})
export class IntercomSnapshotsModule {}
