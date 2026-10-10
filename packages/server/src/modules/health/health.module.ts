import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { PersonasModule } from '../personas/personas.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

// DevicesModule — DeviceClocks (доверие к часам сервера, шаг 97),
// DeviceDiagnosticsService (агрегаты устройств, шаг 125), FREE_DISK_SPACE;
// PersonasModule — PinKeyCheckService и генератор превью (шаг 81).
@Module({
  imports: [DevicesModule, PersonasModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
