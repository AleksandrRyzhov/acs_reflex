import { createHash } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import type { Request } from 'express';
import type { Session, User } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SessionCacheService } from './session-cache.service';
import { SESSION_COOKIE } from './session-cookie';

/**
 * Как часто обновляется `sessions.last_seen_at`. Не на каждый запрос: экран
 * фотоконтроля и журнал шлют запросы на каждый проход, и каждый был бы
 * записью (и сбросом WAL) на SD-карту. Для «Моих сессий» точности в
 * несколько минут достаточно.
 */
export const LAST_SEEN_WRITE_INTERVAL_MS = 5 * 60 * 1000;

/** Запрос с сессией, подставленной SessionGuard. */
export interface AuthenticatedRequest extends Request {
  user: User;
  session: Session;
}

/**
 * Проверка сессии. Вызывается из AccessGuard на каждом маршруте, кроме
 * `@Public()` (вход, health, активация).
 *
 * Токен сессии приходит в cookie `Authorization`; в БД хранится только
 * его хэш (см. AuthService.login) — тот же приём, что и с паролями.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionCache: SessionCacheService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const sessionId: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw new AppException('auth.sessionExpired');
    }

    const tokenHash = hashToken(sessionId);
    const session = await this.sessionCache.getSession(tokenHash);
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      throw new AppException('auth.sessionExpired');
    }

    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || !user.isActive) {
      throw new AppException('auth.sessionExpired');
    }

    let current = session;
    if (Date.now() - session.lastSeenAt.getTime() >= LAST_SEEN_WRITE_INTERVAL_MS) {
      current = await this.prisma.session.update({
        where: { tokenHash },
        data: { lastSeenAt: new Date() },
      });
      // Иначе до истечения кэша каждый запрос снова видел бы старое время и писал.
      this.sessionCache.remember(tokenHash, current);
    }

    request.user = user;
    request.session = current;
    return true;
  }
}

/** Хэш токена сессии — как в AuthService: в БД сам токен не хранится. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
