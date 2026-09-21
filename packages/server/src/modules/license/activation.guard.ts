import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '@reflex/shared';
import { LicenseService } from './license.service';
import { ALLOW_WITHOUT_LICENSE } from './allow-without-license.decorator';

/**
 * Пока система не активирована, доступны только эндпоинты активации
 * и проверки состояния.
 *
 * Guard глобальный: новый эндпоинт закрыт по умолчанию, и о защите
 * не нужно помнить отдельно. Открыть его можно только явно —
 * декоратором @AllowWithoutLicense.
 */
@Injectable()
export class ActivationGuard implements CanActivate {
  constructor(
    private readonly license: LicenseService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_LICENSE, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (allowed) return true;

    if (!this.license.getState().activated) {
      throw new AppException('license.notActivated');
    }

    return true;
  }
}
