import { createHash } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import type { Request } from 'express';
import type { Session, User } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SessionCacheService } from './session-cache.service';

/** Запрос с сессией, подставленной SessionGuard. */
export interface AuthenticatedRequest extends Request {
  user: User;
  session: Session;
}

/**
 * Проверка сессии на защищённых эндпоинтах.
 *
 * Регистрируется точечно: `@UseGuards(SessionGuard)`, а не глобально —
 * часть эндпоинтов (логин, health) должна оставаться доступной без сессии.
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

    const sessionId: unknown = request.cookies?.Authorization;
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

    const updatedSession = await this.prisma.session.update({
      where: { tokenHash },
      data: { lastSeenAt: new Date() },
    });

    request.user = user;
    request.session = updatedSession;
    return true;
  }
}

/** Хэш токена сессии — как в AuthService: в БД сам токен не хранится. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
