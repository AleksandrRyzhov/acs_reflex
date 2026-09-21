import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException, type Permission } from '@reflex/shared';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { PermissionsService } from './permissions.service';
import { REQUIRE_PERMISSIONS } from './require-permissions.decorator';

/**
 * Проверка прав на защищённых эндпоинтах.
 *
 * Регистрируется точечно: `@UseGuards(SessionGuard, PermissionsGuard)` —
 * порядок обязателен, PermissionsGuard работает только вслед за
 * SessionGuard и полагается на `request.user`.
 *
 * В отличие от CsrfGuard, здесь отсутствие метаданных — это не легальный
 * случай «эндпоинт не требует проверки», а ошибка разработчика: guard
 * вешается на эндпоинт точечно и намеренно, и без @RequirePermissions
 * рядом с ним запрос пропускать нельзя — это молча открыло бы маршрут.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly permissionsService: PermissionsService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Permission[]>(REQUIRE_PERMISSIONS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) {
      throw new AppException('permission.denied');
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new AppException('auth.sessionExpired');
    }

    const effective = await this.permissionsService.getEffectivePermissions(request.user);
    const hasAll = required.every((permission) => effective.has(permission));
    if (!hasAll) {
      // Недостающие права намеренно не попадают в params — это подсказка
      // атакующему о структуре системы, а оператору она бесполезна: он
      // всё равно не может выдать их себе сам.
      throw new AppException('permission.denied');
    }

    return true;
  }
}
