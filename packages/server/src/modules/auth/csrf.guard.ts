import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import type { Request } from 'express';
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
  private readonly logger = new Logger(CsrfGuard.name);

  constructor(
    private readonly sessionCache: SessionCacheService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!request.user) throw new AppException('auth.sessionExpired');

    // Отдельный код: чужой адрес — настройка сети, а не устаревшая страница, и
    // клиент не тратит на него повтор со свежим токеном. В лог — оба адреса:
    // администратору по ним видно, что дописать в ALLOWED_ORIGINS или nginx.
    if (trustedOriginOf(request, this.config.allowedOrigins) === null) {
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : 'нет';
      this.logger.warn(`Изменение отклонено: Origin ${origin}, адрес сервера ${ownOriginOf(request) ?? 'нет'}`);
      throw new AppException('auth.originNotAllowed');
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
 * Origin запроса, если ему можно верить: он есть в `ALLOWED_ORIGINS` или
 * совпадает с адресом самого сервера; иначе `null`. Та же проверка, что у
 * CSRF, — и для адреса в QR-коде документа (шаг 143).
 */
export function trustedOriginOf(request: Request, allowedOrigins: readonly string[]): string | null {
  const origin = request.headers.origin;
  if (typeof origin !== 'string') return null;
  return allowedOrigins.includes(origin) || origin === ownOriginOf(request) ? origin : null;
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
function ownOriginOf(request: Request): string | null {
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
