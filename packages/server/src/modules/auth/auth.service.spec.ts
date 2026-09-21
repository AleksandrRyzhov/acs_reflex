import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { isAppException } from '@reflex/shared';
import { PrismaClient } from '../../../generated/prisma/client';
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
    authService = new AuthService(prisma as never, passwordService, sessionCache);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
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
});
