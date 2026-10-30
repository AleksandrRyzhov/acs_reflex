import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { DevicesModule } from '../devices/devices.module';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomController } from './intercom.controller';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { DEFAULT_INTERCOM_MEDIA_SETTINGS, INTERCOM_MEDIA_SETTINGS } from './media/intercom-media.settings';

// Домофония (этап 6, ADR-0033): видео и звук терминала в браузер (шаг 175).
@Module({
  imports: [DevicesModule, AuditModule],
  controllers: [IntercomController],
  providers: [
    IntercomMediaHub,
    IntercomMediaService,
    { provide: INTERCOM_MEDIA_SETTINGS, useValue: DEFAULT_INTERCOM_MEDIA_SETTINGS },
  ],
})
export class IntercomModule {}
