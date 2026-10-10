import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ActivationController } from './activation.controller';
import { ActivationGuard } from './activation.guard';
import { ActivationService } from './activation.service';
import { HwidService } from './hwid.service';
import { LicenseService } from './license.service';

/**
 * Лицензирование и активация.
 *
 * Глобальный: LicenseService и ActivationGuard нужны в любом месте
 * приложения — ActivationGuard вызывает глобальный AccessGuard.
 */
@Global()
@Module({
  // AuthModule — PasswordService и лимит попыток (код настройки); AuditModule — журнал активации и замены ключа.
  imports: [AuthModule, AuditModule],
  controllers: [ActivationController],
  providers: [
    HwidService,
    LicenseService,
    ActivationService,
    ActivationGuard,
  ],
  // ActivationService — DeviceSupervisor (шаг 93) работает только после завершённой настройки.
  exports: [LicenseService, HwidService, ActivationService, ActivationGuard],
})
export class LicenseModule {}
