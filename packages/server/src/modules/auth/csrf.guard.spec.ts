import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isAppException } from '@reflex/shared';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { CsrfGuard } from './csrf.guard';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';
import type { AuthenticatedRequest } from './session.guard';

const ALLOWED_ORIGIN = 'http://localhost:5173';

/**
 * Интеграционный тест: реальная БД для сессии (Prisma не мокается),
 * AppConfigService — простой объект с одним геттером, а не Prisma,
 * мокать его не запрещено.
 */
describe('CsrfGuard', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let sessionCache: SessionCacheService;
  let guard: CsrfGuard;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('csrf-guard');
    prisma = database.prisma;
    sessionCache = new SessionCacheService(prisma as never, new DomainEventsService());
    const config = { allowedOrigins: [ALLOWED_ORIGIN] } as AppConfigService;
    guard = new CsrfGuard(sessionCache, config, new Reflector());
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
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: true,
      },
    });
  }

  async function createSession(userId: string) {
    const sessionToken = crypto.randomUUID();
    const csrfToken = crypto.randomUUID();
    await prisma.session.create({
      data: {
        userId,
        tokenHash: createHash('sha256').update(sessionToken).digest('hex'),
        csrfToken,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        lastSeenAt: new Date(),
      },
    });
    return { sessionToken, csrfToken };
  }

  function contextWithRequest(overrides: Partial<AuthenticatedRequest>): ExecutionContext {
    const request = {
      headers: {},
      cookies: {},
      ...overrides,
    } as unknown as AuthenticatedRequest;
    return {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => function handler() {},
      getClass: () => class TestController {},
    } as unknown as ExecutionContext;
  }

  it('валидный CSRF-токен и разрешённый Origin — guard пропускает', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      cookies: { Authorization: sessionToken },
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-token': csrfToken },
    });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('невалидный CSRF-токен отклоняется с auth.csrfTokenInvalid', async () => {
    const user = await createUser();
    const { sessionToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      cookies: { Authorization: sessionToken },
      headers: { origin: ALLOWED_ORIGIN, 'x-csrf-token': 'чужой-токен' },
    });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.csrfTokenInvalid');
    }
  });

  it('CSRF-токен отсутствует — guard отклоняет', async () => {
    const user = await createUser();
    const { sessionToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      cookies: { Authorization: sessionToken },
      headers: { origin: ALLOWED_ORIGIN },
    });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.csrfTokenInvalid');
    }
  });

  it('Origin не в списке разрешённых — guard отклоняет с auth.csrfTokenInvalid', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      cookies: { Authorization: sessionToken },
      headers: { origin: 'http://evil.example', 'x-csrf-token': csrfToken },
    });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.csrfTokenInvalid');
    }
  });

  // За nginx адрес устройства у заказчика в ALLOWED_ORIGINS не прописан:
  // запрос со своей страницы опознаётся по совпадению Origin с Host и схемой.
  it('Origin совпадает с адресом самого сервера — guard пропускает без ALLOWED_ORIGINS', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      protocol: 'https',
      cookies: { Authorization: sessionToken },
      headers: { host: '192.168.10.5', origin: 'https://192.168.10.5', 'x-csrf-token': csrfToken },
    });

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('чужая страница, запрос на наш адрес (Origin ≠ Host) — guard отклоняет', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    for (const origin of ['https://evil.example', 'http://192.168.10.5', 'https://192.168.10.5:8443']) {
      const context = contextWithRequest({
        user,
        protocol: 'https',
        cookies: { Authorization: sessionToken },
        headers: { host: '192.168.10.5', origin, 'x-csrf-token': csrfToken },
      });

      try {
        await guard.canActivate(context);
        throw new Error(`ожидалось исключение для ${origin}`);
      } catch (error) {
        expect(isAppException(error)).toBe(true);
        if (isAppException(error)) expect(error.code).toBe('auth.csrfTokenInvalid');
      }
    }
  });

  it('нет request.user (SessionGuard не запускался) — guard пропускает', async () => {
    const context = contextWithRequest({
      cookies: {},
      headers: {},
    });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('эндпоинт помечен @SkipCsrf — guard пропускает без проверки токена', async () => {
    const user = await createUser();
    await createSession(user.id);

    const reflectorSkip = {
      getAllAndOverride: () => true,
    } as unknown as Reflector;
    const config = { allowedOrigins: [ALLOWED_ORIGIN] } as AppConfigService;
    const skipGuard = new CsrfGuard(sessionCache, config, reflectorSkip);

    const context = contextWithRequest({
      user,
      cookies: {},
      headers: {},
    });

    const result = await skipGuard.canActivate(context);
    expect(result).toBe(true);
  });
});
