import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { ActivationController } from './activation.controller';
import { ActivationGuard } from './activation.guard';
import { ActivationService } from './activation.service';
import { HwidService } from './hwid.service';
import { LicenseService } from './license.service';

/**
 * Лицензирование и активация.
 *
 * Глобальный: ActivationGuard регистрируется как APP_GUARD и должен
 * получать LicenseService из любого места приложения.
 */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [ActivationController],
  providers: [
    HwidService,
    LicenseService,
    ActivationService,
    {
      // Глобальный guard: новый эндпоинт закрыт по умолчанию,
      // открыть его можно только явным @AllowWithoutLicense.
      provide: APP_GUARD,
      useClass: ActivationGuard,
    },
  ],
  // ActivationService — DeviceSupervisor (шаг 93) работает только после завершённой настройки.
  exports: [LicenseService, HwidService, ActivationService],
})
export class LicenseModule {}
