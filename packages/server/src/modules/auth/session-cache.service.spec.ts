import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { SessionCacheService } from './session-cache.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается.
 */
describe('SessionCacheService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let sessionCache: SessionCacheService;
  let authService: AuthService;

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL не задан — скопируйте .env.example в .env');
    }
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    sessionCache = new SessionCacheService(prisma as never);
    const rateLimit = new RateLimitService(prisma as never);
    authService = new AuthService(prisma as never, passwordService, sessionCache, rateLimit);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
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

  it('logout сбрасывает кэш — после него getSession снова идёт в БД и не находит сессию', async () => {
    const user = await createUser();
    const { sessionId } = await authService.login(user.login, 'Passw0rd!');
    const tokenHash = createHash('sha256').update(sessionId).digest('hex');

    // Прогреваем кэш.
    const cached = await sessionCache.getSession(tokenHash);
    expect(cached).not.toBeNull();

    await authService.logout(sessionId);

    // Сессии больше нет в БД, но если бы кэш не сбросился —
    // getSession всё ещё отдал бы старую запись из памяти.
    const afterLogout = await sessionCache.getSession(tokenHash);
    expect(afterLogout).toBeNull();
  });
});
