import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException, type Permission } from '@reflex/shared';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { PermissionsService } from './permissions.service';
import { REQUIRE_PERMISSIONS } from './require-permissions.decorator';

/**
 * Проверка прав. Вызывается из AccessGuard последней, после сессии и CSRF,
 * на каждом маршруте, кроме `@Public()` и `@SessionOnly()`.
 *
 * Отсутствие `@RequirePermissions` — не «маршрут открыт», а отказ: забытый
 * декоратор закрывает маршрут, а не открывает его всем вошедшим.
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
