import { createHash } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import type { AuthenticatedRequest } from './session.guard';
import { SessionCacheService } from './session-cache.service';
import { SKIP_CSRF } from './skip-csrf.decorator';

/**
 * Проверка CSRF-токена и Origin на изменяющих запросах (OWASP double-submit).
 *
 * Действует только вслед за SessionGuard: если `request.user` не
 * установлен, аутентифицированной сессии ещё нет и CSRF-токен
 * проверять не с чем (например, логин — там применяется @SkipCsrf).
 *
 * Регистрируется точечно: `@UseGuards(SessionGuard, CsrfGuard)` на
 * эндпоинтах, изменяющих данные.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly sessionCache: SessionCacheService,
    private readonly config: AppConfigService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // SessionGuard ещё не отработал (или эндпоинт открыт без сессии) —
    // проверять CSRF не с чем.
    if (!request.user) return true;

    const origin = request.headers.origin;
    if (typeof origin !== 'string' || !this.config.allowedOrigins.includes(origin)) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const providedToken = request.headers['x-csrf-token'];
    if (typeof providedToken !== 'string' || providedToken.length === 0) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const sessionId: unknown = request.cookies?.Authorization;
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const tokenHash = hashToken(sessionId);
    const expectedToken = await this.sessionCache.getCsrfToken(tokenHash);
    if (!expectedToken || expectedToken !== providedToken) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    return true;
  }
}

/** Хэш токена сессии — как в SessionGuard: сессия ищется по хэшу, не по самому токену. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
