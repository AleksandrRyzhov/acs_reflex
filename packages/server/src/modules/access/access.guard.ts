import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException, type FeatureName } from '@reflex/shared';
import type { Request } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { CsrfGuard } from '../auth/csrf.guard';
import { SessionGuard } from '../auth/session.guard';
import { ActivationGuard } from '../license/activation.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { ACCESS_FEATURE, ACCESS_PUBLIC, ACCESS_SESSION_ONLY } from './access.decorators';
import { serverFeatures } from './features';

/** Методы, которые ничего не меняют: CSRF им не нужен. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Единственный глобальный guard: доступ к любому маршруту закрыт, пока маршрут
 * явно не объявил, кому он открыт. Проверки — в фиксированном порядке:
 *
 * 1. Лицензия и первичная настройка (ActivationGuard; `@AllowWithoutLicense`).
 * 2. `@Public()` — дальше не проверяется ничего.
 * 3. Сессия (SessionGuard) — подставляет `request.user`.
 * 4. CSRF (CsrfGuard) — на каждом изменяющем методе, без исключений.
 * 5. `@RequireFeature()` — функция выключена в `.env` — 404 `feature.disabled`
 *    (ADR-0052). После сессии: аноним не узнаёт, какие функции выключены.
 * 6. `@SessionOnly()` — достаточно сессии.
 * 7. Права (PermissionsGuard): маршрут без `@RequirePermissions` получает
 *    отказ, а не открывается.
 *
 * Раньше сессия, CSRF и права вешались на каждый маршрут вручную
 * (`@UseGuards(...)`), и забытая строка молча открывала маршрут всем.
 * Теперь забытое объявление закрывает маршрут — ошибку видно сразу, а
 * матричный тест (access.matrix.e2e.spec.ts) не даёт её закоммитить.
 *
 * Одним guard'ом, а не четырьмя APP_GUARD: порядок нескольких глобальных
 * guard'ов из разных модулей задаёт порядок инициализации модулей, а
 * проверка прав до проверки сессии сломалась бы молча.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly activation: ActivationGuard,
    private readonly session: SessionGuard,
    private readonly csrf: CsrfGuard,
    private readonly permissions: PermissionsGuard,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!(await this.activation.canActivate(context))) return false;
    if (this.flag(context, ACCESS_PUBLIC)) return true;

    if (!(await this.session.canActivate(context))) return false;

    const method = context.switchToHttp().getRequest<Request>().method.toUpperCase();
    if (!SAFE_METHODS.has(method) && !(await this.csrf.canActivate(context))) return false;

    const feature = this.reflector.getAllAndOverride<FeatureName | undefined>(ACCESS_FEATURE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (feature !== undefined && !serverFeatures(this.config)[feature]) {
      throw new AppException('feature.disabled', { feature });
    }

    if (this.flag(context, ACCESS_SESSION_ONLY)) return true;
    return this.permissions.canActivate(context);
  }

  private flag(context: ExecutionContext, key: string): boolean {
    return this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]) === true;
  }
}
