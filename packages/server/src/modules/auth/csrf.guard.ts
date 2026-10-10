import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import type { AuthenticatedRequest } from './session.guard';
import { SessionCacheService } from './session-cache.service';
import { SESSION_COOKIE } from './session-cookie';

/**
 * Проверка CSRF-токена и Origin на изменяющих запросах (OWASP double-submit).
 *
 * Вызывается из AccessGuard вслед за SessionGuard на каждом изменяющем методе
 * (POST, PUT, PATCH, DELETE) любого маршрута, кроме `@Public()`. Без
 * `request.user` отказывает: проверять токен не с чем, а пропустить — значит
 * открыть маршрут, если порядок проверок когда-нибудь сломается.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly sessionCache: SessionCacheService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!request.user) throw new AppException('auth.sessionExpired');

    const origin = request.headers.origin;
    if (typeof origin !== 'string' || !(this.config.allowedOrigins.includes(origin) || origin === ownOriginOf(request))) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const providedToken = request.headers['x-csrf-token'];
    if (typeof providedToken !== 'string' || providedToken.length === 0) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const sessionId: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    const tokenHash = hashToken(sessionId);
    const expectedToken = await this.sessionCache.getCsrfToken(tokenHash);
    if (!expectedToken || !sameToken(expectedToken, providedToken)) {
      throw new AppException('auth.csrfTokenInvalid');
    }

    return true;
  }
}

/**
 * Origin самого сервера — так, как его видит браузер: схема (за nginx — из
 * X-Forwarded-Proto, которому верим только от loopback, см. app.setup.ts) и
 * Host запроса. Запрос со своей же страницы проходит без настройки
 * ALLOWED_ORIGINS — адрес устройства у заказчика при сборке образа не известен
 * и может смениться. Чужая страница сюда не попадает: Origin ставит браузер,
 * а Host — адрес, на который браузер шлёт запрос, т. е. наш. Host берётся
 * из заголовка, а не `request.hostname`: тот читает X-Forwarded-Host, а nginx
 * передаёт адрес в самом Host ($http_host, вместе с портом).
 */
function ownOriginOf(request: AuthenticatedRequest): string | null {
  const host = request.headers.host;
  if (typeof host !== 'string' || host.length === 0) return null;
  return `${request.protocol}://${host}`;
}

/** Сравнение за постоянное время: время отказа не подсказывает, сколько символов токена совпало. */
function sameToken(expected: string, provided: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Хэш токена сессии — как в SessionGuard: сессия ищется по хэшу, не по самому токену. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
