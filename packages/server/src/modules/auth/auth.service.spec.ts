import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { isAppException } from '@reflex/shared';
import { PrismaClient } from '../../../generated/prisma/client';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * как раз ограничения и связи, которые мок не воспроизведёт.
 */
describe('AuthService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let authService: AuthService;

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL не задан — скопируйте .env.example в .env');
    }
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    const sessionCache = new SessionCacheService(prisma as never);
    const rateLimit = new RateLimitService(prisma as never);
    authService = new AuthService(prisma as never, passwordService, sessionCache, rateLimit);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
    await prisma.loginAttempt.deleteMany();
  });

  async function createUser(overrides: { isActive?: boolean } = {}) {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый оператор',
        isActive: overrides.isActive ?? true,
      },
    });
  }

  it('успешный логин создаёт сессию и возвращает токен с csrf', async () => {
    const user = await createUser();

    const result = await authService.login(user.login, 'Passw0rd!');

    expect(result.sessionId).toBeString();
    expect(result.csrfToken).toBeString();
    expect(result.sessionId).not.toBe(result.csrfToken);

    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.csrfToken).toBe(result.csrfToken);
    // В БД должен лежать хэш токена, а не сам токен.
    expect(sessions[0]?.tokenHash).not.toBe(result.sessionId);
    expect(sessions[0]?.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('неверный пароль отклоняется с auth.invalidCredentials', async () => {
    const user = await createUser();

    const attempt = authService.login(user.login, 'НеверныйПароль1!');

    await expect(attempt).rejects.toThrow();
    try {
      await authService.login(user.login, 'НеверныйПароль1!');
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.invalidCredentials');
    }

    expect(await prisma.session.count()).toBe(0);
  });

  it('несуществующий пользователь отклоняется с auth.invalidCredentials', async () => {
    try {
      await authService.login('нет-такого-логина', 'Passw0rd!');
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.invalidCredentials');
    }
  });

  it('отключённый пользователь отклоняется с auth.userDeactivated', async () => {
    const user = await createUser({ isActive: false });

    try {
      await authService.login(user.login, 'Passw0rd!');
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.userDeactivated');
    }

    expect(await prisma.session.count()).toBe(0);
  });

  it('logout удаляет сессию по токену', async () => {
    const user = await createUser();
    const { sessionId } = await authService.login(user.login, 'Passw0rd!');
    expect(await prisma.session.count()).toBe(1);

    await authService.logout(sessionId);

    expect(await prisma.session.count()).toBe(0);
  });

  it('logout с неизвестным токеном ничего не ломает', async () => {
    await expect(async () => {
      await authService.logout('несуществующий-токен');
    }).not.toThrow();
  });

  it('recordAttempt пишет в БД, checkLogin читает оттуда', async () => {
    const user = await createUser();
    const ipAddress = `10.0.0.${Math.floor(Math.random() * 254) + 1}`;

    // 5 неудачных попыток — лимит исчерпан, но проверяем это на новом
    // экземпляре сервиса, читающем состояние из БД, а не из его памяти.
    for (let i = 0; i < 5; i++) {
      await expect(async () => {
        await authService.login(user.login, 'НеверныйПароль1!', { ipAddress });
      }).toThrow();
    }
    expect(await prisma.loginAttempt.count({ where: { ipAddress } })).toBe(5);

    // Новый экземпляр сервисов — имитирует перезапуск процесса: память
    // пуста, checkLogin должен восстановить счётчик из БД.
    const freshRateLimit = new RateLimitService(prisma as never);
    const freshSessionCache = new SessionCacheService(prisma as never);
    const freshAuthService = new AuthService(prisma as never, passwordService, freshSessionCache, freshRateLimit);

    // 6-я попытка (уже на новом экземпляре) должна упереться в блокировку,
    // восстановленную из БД, а не пройти валидацию пароля заново.
    try {
      await freshAuthService.login(user.login, 'НеверныйПароль1!', { ipAddress });
      throw new Error('ожидалась блокировка');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) {
        expect(error.code).toBe('auth.tooManyAttempts');
        expect(error.params?.seconds).toBe(300);
      }
    }
  });
});
