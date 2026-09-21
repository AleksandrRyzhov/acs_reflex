import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';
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
  ) {}

  async login(login: string, password: string, context: LoginContext = {}): Promise<LoginResult> {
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

    return { sessionId: sessionToken, csrfToken };
  }

  async logout(sessionId: string): Promise<void> {
    // sessionId — тот же случайный токен, что вернул login, а не id
    // строки в БД: ищем по хэшу, как и при проверке сессии.
    const tokenHash = hashToken(sessionId);
    await this.prisma.session.deleteMany({ where: { tokenHash } });
    // Иначе SessionGuard ещё до 5 минут пускал бы по кэшу уже отозванный токен.
    this.sessionCache.invalidateCache(tokenHash);
  }
}

/**
 * Хэш токена сессии, а не сам токен — как с паролями: утечка БД
 * не должна давать действующие сессии.
 */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
