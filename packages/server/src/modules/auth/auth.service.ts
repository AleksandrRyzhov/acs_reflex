import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException, isAppException, type SessionInfo } from '@reflex/shared';
import type { Session } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';

/** Сессия живёт сутки — дольше рабочей смены, но не бессрочно. */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** Данные для создания сессии, известные только на HTTP-слое. */
export interface LoginContext {
  userAgent?: string;
  ipAddress?: string;
}

export interface LoginResult {
  sessionId: string;
  csrfToken: string;
}

/**
 * Вход и выход операторов.
 *
 * Сессия — случайный токен, в БД хранится только его хэш (как с паролями):
 * утечка таблицы sessions не должна давать чужие сессии.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordService: PasswordService,
    private readonly sessionCache: SessionCacheService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async login(login: string, password: string, context: LoginContext = {}): Promise<LoginResult> {
    // Сначала проверка лимита — иначе неудачная попытка не защитит от атаки.
    await this.rateLimit.checkLogin(context.ipAddress);

    try {
      const user = await this.prisma.user.findUnique({ where: { login } });
      if (!user) {
        throw new AppException('auth.invalidCredentials');
      }

      if (!user.isActive) {
        throw new AppException('auth.userDeactivated');
      }

      const passwordValid = await this.passwordService.verify(password, user.passwordHash);
      if (!passwordValid) {
        throw new AppException('auth.invalidCredentials');
      }

      // Случайный токен уходит клиенту (в cookie), в БД остаётся только
      // его хэш — как с паролями: утечка таблицы sessions не должна
      // давать действующие сессии.
      const sessionToken = randomUUID();
      const csrfToken = randomUUID();

      await this.prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(sessionToken),
          csrfToken,
          userAgent: context.userAgent,
          ipAddress: context.ipAddress,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        },
      });

      // Успешный вход — попытка засчитывается последней, после создания
      // сессии: login может вызываться повторно на тех же данных
      // (перезагрузка браузера, двойной клик), и запись попытки раньше
      // сожгла бы лимит впустую на идемпотентном повторе успешного логина.
      await this.rateLimit.recordAttempt(context.ipAddress);

      return { sessionId: sessionToken, csrfToken };
    } catch (error) {
      // Неудачная попытка (неверный пароль/логин, отключённый пользователь)
      // засчитывается сразу — иначе от неё и не было бы защиты brute-force.
      // Повторный клик с тем же неверным паролем — это по сути новая
      // попытка атакующего, её тоже стоит учитывать.
      if (isAppException(error) && (error.code === 'auth.invalidCredentials' || error.code === 'auth.userDeactivated')) {
        await this.rateLimit.recordAttempt(context.ipAddress);
      }
      throw error;
    }
  }

  async logout(sessionId: string): Promise<void> {
    // sessionId — тот же случайный токен, что вернул login, а не id
    // строки в БД: ищем по хэшу, как и при проверке сессии.
    const tokenHash = hashToken(sessionId);
    await this.prisma.session.deleteMany({ where: { tokenHash } });
    // Иначе SessionGuard ещё до 5 минут пускал бы по кэшу уже отозванный токен.
    this.sessionCache.invalidateCache(tokenHash);
  }

  /** Сессии пользователя, отсортированные по последней активности. Без tokenHash и csrfToken. */
  async listSessions(userId: string, currentSessionId: string): Promise<SessionInfo[]> {
    const sessions = await this.prisma.session.findMany({
      where: { userId },
      orderBy: { lastSeenAt: 'desc' },
    });

    return sessions.map((session) => toSessionInfo(session, session.id === currentSessionId));
  }

  /** Закрывает чужую (в смысле «другую свою») сессию. Закрытие текущей — через logout. */
  async revokeSession(userId: string, sessionId: string, currentSessionId: string): Promise<void> {
    if (sessionId === currentSessionId) {
      throw new AppException('auth.sessionNotOwned');
    }

    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session) {
      throw new AppException('common.notFound');
    }
    if (session.userId !== userId) {
      throw new AppException('auth.sessionNotOwned');
    }

    await this.prisma.session.delete({ where: { id: sessionId } });
    this.sessionCache.invalidateCache(session.tokenHash);
  }
}

function toSessionInfo(session: Session, current: boolean): SessionInfo {
  return {
    id: session.id,
    userAgent: session.userAgent,
    ipAddress: session.ipAddress,
    createdAt: session.createdAt.toISOString(),
    lastSeenAt: session.lastSeenAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
    current,
  };
}

/**
 * Хэш токена сессии, а не сам токен — как с паролями: утечка БД
 * не должна давать действующие сессии.
 */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
