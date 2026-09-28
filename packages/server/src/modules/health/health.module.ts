import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { HealthController } from './health.controller';

// DevicesModule — DeviceClocks: доверие к часам сервера (шаг 97).
@Module({
  imports: [DevicesModule],
  controllers: [HealthController],
})
export class HealthModule {}
