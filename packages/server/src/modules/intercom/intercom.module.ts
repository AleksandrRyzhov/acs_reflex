import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DevicesModule } from '../devices/devices.module';
import { IntercomDevices } from './intercom-devices';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomController } from './intercom.controller';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { DEFAULT_INTERCOM_MEDIA_SETTINGS, INTERCOM_MEDIA_SETTINGS } from './media/intercom-media.settings';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from './talk/intercom-talk.settings';
import { IntercomTalks } from './talk/intercom-talks';

// Домофония (этап 6, ADR-0033): видео и звук терминала в браузер (шаг 175), голос оператора на терминал (шаг 176).
@Module({
  imports: [DevicesModule, AuditModule, AuthModule],
  controllers: [IntercomController],
  providers: [
    IntercomDevices,
    IntercomMediaHub,
    IntercomMediaService,
    IntercomTalks,
    { provide: INTERCOM_MEDIA_SETTINGS, useValue: DEFAULT_INTERCOM_MEDIA_SETTINGS },
    { provide: INTERCOM_TALK_SETTINGS, useValue: DEFAULT_INTERCOM_TALK_SETTINGS },
  ],
})
export class IntercomModule {}
