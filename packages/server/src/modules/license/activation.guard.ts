import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '@reflex/shared';
import { ActivationService } from './activation.service';
import { LicenseService } from './license.service';
import { ALLOW_WITHOUT_LICENSE } from './allow-without-license.decorator';

/**
 * Пока система не готова к работе, доступны только эндпоинты
 * активации, настройки и проверки состояния.
 *
 * Первая проверка глобального AccessGuard: новый эндпоинт закрыт по
 * умолчанию, и о защите не нужно помнить отдельно. Открыть его можно только
 * явно — декоратором @AllowWithoutLicense.
 */
@Injectable()
export class ActivationGuard implements CanActivate {
  constructor(
    private readonly license: LicenseService,
    private readonly activation: ActivationService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_LICENSE, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (allowed) return true;

    if (!this.license.getState().activated) {
      throw new AppException('license.notActivated');
    }

    // Лицензия есть, но администратор ещё не создан: на фабрично
    // подготовленном устройстве до первой настройки система не должна
    // отвечать на обычные запросы — иначе данные можно было бы менять
    // вообще без учётной записи.
    if ((await this.activation.stage()) === 'setup') {
      throw new AppException('license.setupRequired');
    }

    return true;
  }
}
