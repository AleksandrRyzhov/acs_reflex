import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DevicesModule } from '../devices/devices.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { SipAccountsRepository, SipPasswordCipher } from './sip/sip-accounts.repository';
import { SipDiagnosticsModule } from './sip/sip-diagnostics.module';
import { SipCallMediaService } from './sip/sip-call-media';
import { SipStation } from './sip/sip-station';
import { IntercomNumbersController } from './numbers/intercom-numbers.controller';
import { IntercomNumbersRepository } from './numbers/intercom-numbers.repository';
import { IntercomNumbersService } from './numbers/intercom-numbers.service';
import { UserIntercomNumbersController } from './numbers/user-intercom-numbers.controller';
import { IntercomCallsController } from './calls/intercom-calls.controller';
import { CenterCallTransport } from './calls/center-call-transport';
import { IntercomCalls } from './calls/intercom-calls';
import { DEFAULT_INTERCOM_CALL_SETTINGS, INTERCOM_CALL_SETTINGS } from './calls/intercom-call.settings';
import { IntercomDevices } from './intercom-devices';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomController } from './intercom.controller';
import { IntercomCallSnapshots } from './missed/intercom-call-snapshots';
import { IntercomMissedCallsController } from './missed/intercom-missed-calls.controller';
import { IntercomMissedCallsService } from './missed/intercom-missed-calls.service';
import { IntercomSnapshotsModule } from './missed/intercom-snapshots.module';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { DEFAULT_INTERCOM_MEDIA_SETTINGS, INTERCOM_MEDIA_SETTINGS } from './media/intercom-media.settings';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS } from './talk/intercom-talk.settings';
import { IntercomTalks } from './talk/intercom-talks';

// Домофония (этап 6): видео и звук (шаг 175), голос оператора (шаг 176), справочник номеров (шаг 211),
// SIP-станция терминалов (шаг 213), вызов по номеру (шаг 215), RTP вызова (шаг 216), кнопка «Центр» (шаг 178),
// пропущенные вызовы со снимком звонящего (шаг 217).
@Module({
  imports: [DevicesModule, AuditModule, AuthModule, PermissionsModule, SipDiagnosticsModule, IntercomSnapshotsModule],
  controllers: [
    IntercomNumbersController,
    UserIntercomNumbersController,
    IntercomController,
    IntercomMissedCallsController,
    IntercomCallsController,
  ],
  providers: [
    IntercomNumbersRepository,
    IntercomNumbersService,
    IntercomDevices,
    IntercomMediaHub,
    IntercomMediaService,
    IntercomTalks,
    SipCallMediaService,
    IntercomCalls,
    CenterCallTransport,
    IntercomCallSnapshots,
    IntercomMissedCallsService,
    { provide: INTERCOM_MEDIA_SETTINGS, useValue: DEFAULT_INTERCOM_MEDIA_SETTINGS },
    { provide: INTERCOM_TALK_SETTINGS, useValue: DEFAULT_INTERCOM_TALK_SETTINGS },
    { provide: INTERCOM_CALL_SETTINGS, useValue: DEFAULT_INTERCOM_CALL_SETTINGS },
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
