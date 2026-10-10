import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { isAppException } from '@reflex/shared';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { testPasswordHash } from '../../testing/test-password';
import { SessionCacheService } from './session-cache.service';
import type { AuthenticatedRequest } from './session.guard';
import { SessionGuard } from './session.guard';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * как раз запросы к БД и обновление lastSeenAt.
 */
describe('SessionGuard', () => {
  let prisma: PrismaClient;
  let sessionCache: SessionCacheService;
  let guard: SessionGuard;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('session-guard');
    prisma = database.prisma;
    sessionCache = new SessionCacheService(prisma as never, new DomainEventsService());
    guard = new SessionGuard(prisma as never, sessionCache);
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
  });

  async function createUser() {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await testPasswordHash(),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
  }

  async function createSession(userId: string, overrides: { expiresAt?: Date } = {}) {
    const sessionToken = crypto.randomUUID();
    const tokenHash = createHash('sha256').update(sessionToken).digest('hex');
    const lastSeenAt = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.session.create({
      data: {
        userId,
        tokenHash,
        csrfToken: crypto.randomUUID(),
        expiresAt: overrides.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000),
        lastSeenAt,
      },
    });
    return { sessionToken, tokenHash, lastSeenAt };
  }

  function contextWithCookie(sessionId: string | undefined): {
    context: ExecutionContext;
    request: Partial<AuthenticatedRequest>;
  } {
    const request: Partial<AuthenticatedRequest> = {
      cookies: sessionId === undefined ? {} : { Authorization: sessionId },
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  it('сессия на месте и не истекла — guard пропускает и обновляет lastSeenAt', async () => {
    const user = await createUser();
    const { sessionToken, tokenHash, lastSeenAt } = await createSession(user.id);
    const { context, request } = contextWithCookie(sessionToken);

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(request.user?.id).toBe(user.id);

    const session = await prisma.session.findUnique({ where: { tokenHash } });
    expect(session?.lastSeenAt.getTime()).toBeGreaterThan(lastSeenAt.getTime());
  });

  it('повторный запрос в пределах интервала не пишет lastSeenAt — без записи на SD на каждый запрос', async () => {
    const user = await createUser();
    const { sessionToken, tokenHash } = await createSession(user.id);

    await guard.canActivate(contextWithCookie(sessionToken).context);
    const first = await prisma.session.findUniqueOrThrow({ where: { tokenHash } });

    for (let i = 0; i < 3; i++) {
      const { context, request } = contextWithCookie(sessionToken);
      expect(await guard.canActivate(context)).toBe(true);
      expect(request.session?.tokenHash).toBe(tokenHash);
    }

    const after = await prisma.session.findUniqueOrThrow({ where: { tokenHash } });
    expect(after.lastSeenAt.getTime()).toBe(first.lastSeenAt.getTime());
  });

  it('истёкшая сессия отклоняется с auth.sessionExpired', async () => {
    const user = await createUser();
    const { sessionToken } = await createSession(user.id, {
      expiresAt: new Date(Date.now() - 1000),
    });
    const { context } = contextWithCookie(sessionToken);

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.sessionExpired');
    }
  });

  it('сессия не найдена — guard отклоняет с auth.sessionExpired', async () => {
    const { context } = contextWithCookie('несуществующий-токен');

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.sessionExpired');
    }
  });

  it('cookie отсутствует — guard отклоняет с auth.sessionExpired', async () => {
    const { context } = contextWithCookie(undefined);

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.sessionExpired');
    }
  });

  it('повторный запрос берёт сессию из кэша, не идёт в БД', async () => {
    const user = await createUser();
    const { sessionToken, tokenHash } = await createSession(user.id);

    const { context: firstContext } = contextWithCookie(sessionToken);
    await guard.canActivate(firstContext);

    // Меняем сессию в БД в обход кэша: если бы guard шёл в БД,
    // он увидел бы новую дату истечения.
    await prisma.session.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const { context: secondContext, request } = contextWithCookie(sessionToken);
    const result = await guard.canActivate(secondContext);

    expect(result).toBe(true);
    expect(request.user?.id).toBe(user.id);
  });
});
