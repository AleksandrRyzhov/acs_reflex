import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DevicesModule } from '../devices/devices.module';
import { SipAccountsRepository, SipPasswordCipher } from './sip/sip-accounts.repository';
import { SipDiagnosticsModule } from './sip/sip-diagnostics.module';
import { SipStation } from './sip/sip-station';
import { IntercomNumbersController } from './numbers/intercom-numbers.controller';
import { IntercomNumbersRepository } from './numbers/intercom-numbers.repository';
import { IntercomNumbersService } from './numbers/intercom-numbers.service';
import { UserIntercomNumbersController } from './numbers/user-intercom-numbers.controller';
import { IntercomDevices } from './intercom-devices';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomController } from './intercom.controller';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { DEFAULT_INTERCOM_MEDIA_SETTINGS, INTERCOM_MEDIA_SETTINGS } from './media/intercom-media.settings';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from './talk/intercom-talk.settings';
import { IntercomTalks } from './talk/intercom-talks';

// Домофония (этап 6): видео и звук (шаг 175), голос оператора (шаг 176), справочник номеров (шаг 211),
// SIP-станция терминалов (шаг 213).
@Module({
  imports: [DevicesModule, AuditModule, AuthModule, SipDiagnosticsModule],
  controllers: [IntercomNumbersController, UserIntercomNumbersController, IntercomController],
  providers: [
    IntercomNumbersRepository,
    IntercomNumbersService,
    IntercomDevices,
    IntercomMediaHub,
    IntercomMediaService,
    IntercomTalks,
    { provide: INTERCOM_MEDIA_SETTINGS, useValue: DEFAULT_INTERCOM_MEDIA_SETTINGS },
    { provide: INTERCOM_TALK_SETTINGS, useValue: DEFAULT_INTERCOM_TALK_SETTINGS },
    {
      provide: SipPasswordCipher,
      useFactory: (config: AppConfigService) => new SipPasswordCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    SipAccountsRepository,
    SipStation,
  ],
})
export class IntercomModule {}
