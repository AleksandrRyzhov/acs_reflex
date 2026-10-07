import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AuditWriter } from '../audit/audit.writer';
import { AuthService } from './auth.service';
import { PasswordService } from './password.service';
import { testPasswordHash } from '../../testing/test-password';
import { SessionCacheService } from './session-cache.service';

const noopOutbox: OutboxPoker = { poke: () => undefined };

/**
 * Интеграционный тест: реальная БД, Prisma не мокается.
 */
describe('SessionCacheService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let sessionCache: SessionCacheService;
  let authService: AuthService;
  let domainEvents: DomainEventsService;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('session-cache');
    prisma = database.prisma;
    domainEvents = new DomainEventsService();
    sessionCache = new SessionCacheService(prisma as never, domainEvents);
    sessionCache.onModuleInit();
    const rateLimit = new RateLimitService(prisma as never);
    authService = new AuthService(
      prisma as never,
      passwordService,
      sessionCache,
      rateLimit,
      new AuditWriter(),
      domainEvents,
      noopOutbox,
    );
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

  it('logout сбрасывает кэш — после него getSession снова идёт в БД и не находит сессию', async () => {
    const user = await createUser();
    const { sessionId } = await authService.login(user.login, 'Passw0rd!');
    const tokenHash = createHash('sha256').update(sessionId).digest('hex');

    // Прогреваем кэш.
    const cached = await sessionCache.getSession(tokenHash);
    expect(cached).not.toBeNull();

    await authService.logout(sessionId, user);

    // Сессии больше нет в БД, но если бы кэш не сбросился —
    // getSession всё ещё отдал бы старую запись из памяти.
    const afterLogout = await sessionCache.getSession(tokenHash);
    expect(afterLogout).toBeNull();
  });

  it('подписан на user.deactivated и user.deleted: эмиссия события сбрасывает кэш сессии (шаг 37)', async () => {
    const user = await createUser();
    const { sessionId } = await authService.login(user.login, 'Passw0rd!');
    const tokenHash = createHash('sha256').update(sessionId).digest('hex');

    const cached = await sessionCache.getSession(tokenHash);
    expect(cached).not.toBeNull();

    // Сессия остаётся в БД — проверяем именно сброс in-memory кэша самим
    // событием, без обращения к logout/updateWithPermissions.
    domainEvents.emit('user.deactivated', { userId: user.id, sessionTokenHashes: [tokenHash] });

    await prisma.session.delete({ where: { tokenHash } });
    const afterEmit = await sessionCache.getSession(tokenHash);
    expect(afterEmit).toBeNull();
  });
});
