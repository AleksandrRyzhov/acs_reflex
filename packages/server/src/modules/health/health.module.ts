import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PersonasModule } from '../personas/personas.module';
import { StorageModule } from '../storage/storage.module';
import { SystemModule } from '../system/system.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

// DevicesModule — DeviceClocks (доверие к часам сервера, шаг 97),
// DeviceDiagnosticsService (агрегаты устройств, шаг 125), FREE_DISK_SPACE;
// PersonasModule — PinKeyCheckService и генератор превью (шаг 81);
// SystemModule — состояние резервного копирования (шаг 83);
// NotificationsModule — состояние Telegram-бота (шаг 159);
// StorageModule — сбой автоархива журнала (шаг 235).
@Module({
  imports: [DevicesModule, PersonasModule, SystemModule, NotificationsModule, StorageModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
