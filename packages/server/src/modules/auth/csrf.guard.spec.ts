import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { isAppException } from '@reflex/shared';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { CsrfGuard } from './csrf.guard';
import { testPasswordHash } from '../../testing/test-password';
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
    guard = new CsrfGuard(sessionCache, config);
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

  it('Origin не в списке разрешённых — guard отклоняет с auth.originNotAllowed', async () => {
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
      if (isAppException(error)) expect(error.code).toBe('auth.originNotAllowed');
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
        if (isAppException(error)) expect(error.code).toBe('auth.originNotAllowed');
      }
    }
  });

  // Телефон в той же сети: страница открыта по адресу компьютера, прокси
  // (Vite в разработке, nginx на устройстве) передаёт Host как есть.
  it('страница открыта по адресу в сети (http, нестандартный порт) — guard пропускает без ALLOWED_ORIGINS', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      protocol: 'http',
      cookies: { Authorization: sessionToken },
      headers: { host: '192.168.0.42:5173', origin: 'http://192.168.0.42:5173', 'x-csrf-token': csrfToken },
    });

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('нет Origin — guard отклоняет с auth.originNotAllowed, даже с верным токеном', async () => {
    const user = await createUser();
    const { sessionToken, csrfToken } = await createSession(user.id);

    const context = contextWithRequest({
      user,
      protocol: 'https',
      cookies: { Authorization: sessionToken },
      headers: { host: '192.168.10.5', 'x-csrf-token': csrfToken },
    });

    const error = await expectRejects(() => guard.canActivate(context));
    expect(isAppException(error) && error.code).toBe('auth.originNotAllowed');
  });

  it('нет request.user (SessionGuard не запускался) — guard отказывает, а не пропускает', async () => {
    const context = contextWithRequest({
      cookies: {},
      headers: {},
    });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.sessionExpired');
    }
  });
});
