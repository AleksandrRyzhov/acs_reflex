import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { isAppException } from '@reflex/shared';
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
import { expectRejects } from '../../testing/expect-rejects';

/** poke() не тестируется здесь — своя проверка в with-domain-events.spec.ts и outbox.dispatcher.spec.ts. */
const noopOutbox: OutboxPoker = { poke: () => undefined };

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * как раз ограничения и связи, которые мок не воспроизведёт.
 */
describe('AuthService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let authService: AuthService;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('auth-service');
    prisma = database.prisma;
    const sessionCache = new SessionCacheService(prisma as never, new DomainEventsService());
    const rateLimit = new RateLimitService(prisma as never);
    authService = new AuthService(
      prisma as never,
      passwordService,
      sessionCache,
      rateLimit,
      new AuditWriter(),
      new DomainEventsService(),
      noopOutbox,
    );
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
    await prisma.loginAttempt.deleteMany();
  });

  async function createUser(overrides: { isActive?: boolean } = {}) {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await testPasswordHash(),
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

    await authService.logout(sessionId, user);

    expect(await prisma.session.count()).toBe(0);
  });

  it('logout с неизвестным токеном ничего не ломает', async () => {
    const user = await createUser();
    await authService.logout('несуществующий-токен', user);
  });

  it('recordAttempt пишет в БД, checkLogin читает оттуда', async () => {
    const user = await createUser();
    const ipAddress = `10.0.0.${Math.floor(Math.random() * 254) + 1}`;

    // 5 неудачных попыток — лимит исчерпан, но проверяем это на новом
    // экземпляре сервиса, читающем состояние из БД, а не из его памяти.
    for (let i = 0; i < 5; i++) {
      await expectRejects(async () => {
        await authService.login(user.login, 'НеверныйПароль1!', { ipAddress });
      });
    }
    expect(await prisma.loginAttempt.count({ where: { ipAddress } })).toBe(5);

    // Новый экземпляр сервисов — имитирует перезапуск процесса: память
    // пуста, checkLogin должен восстановить счётчик из БД.
    const freshRateLimit = new RateLimitService(prisma as never);
    const freshSessionCache = new SessionCacheService(prisma as never, new DomainEventsService());
    const freshAuthService = new AuthService(
      prisma as never,
      passwordService,
      freshSessionCache,
      freshRateLimit,
      new AuditWriter(),
      new DomainEventsService(),
      noopOutbox,
    );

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

  // --- Аудит аутентификации (шаг 36) ---

  it('успешный вход создаёт auth.loginSucceeded с IP и User-Agent', async () => {
    const user = await createUser();

    await authService.login(user.login, 'Passw0rd!', {
      ipAddress: '203.0.113.10',
      userAgent: 'test-agent/1.0',
    });

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'auth.loginSucceeded' } });
    expect(event.actorUserId).toBe(user.id);
    expect(event.actorLoginSnapshot).toBe(user.login);
    expect(event.ipAddress).toBe('203.0.113.10');
    expect(event.userAgent).toBe('test-agent/1.0');
  });

  it('неудачный вход создаёт auth.loginFailed с введённым логином и actorUserId = null', async () => {
    const user = await createUser();

    await expectRejects(async () => {
      await authService.login(user.login, 'НеверныйПароль1!', { ipAddress: '203.0.113.11' });
    });

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'auth.loginFailed' } });
    expect(event.actorUserId).toBeNull();
    expect(event.summary).toContain(user.login);
    // Существующий пользователь идёт как target (видно, кого пытались
    // взломать), но не как actor — неудачная попытка не доказывает,
    // что действовал именно он.
    expect(event.userId).toBe(user.id);
  });

  it('вход несуществующим логином не падает мимо AppException и пишет событие с actorUserId = null', async () => {
    await expectRejects(async () => {
      await authService.login('нет-такого-пользователя', 'что-угодно', { ipAddress: '203.0.113.12' });
    });

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'auth.loginFailed' } });
    expect(event.actorUserId).toBeNull();
    expect(event.summary).toContain('нет-такого-пользователя');
  });

  it('пароль не встречается ни в одном текстовом поле события', async () => {
    const user = await createUser();
    const secretPassword = 'СуперСекретныйПароль1!';

    await expectRejects(async () => {
      await authService.login(user.login, secretPassword, { ipAddress: '203.0.113.13' });
    });
    await authService.login(user.login, 'Passw0rd!', { ipAddress: '203.0.113.13' });

    const events = await prisma.event.findMany();
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      for (const [column, value] of Object.entries(event)) {
        if (typeof value === 'string') {
          expect(value, `${column} содержит пароль`).not.toContain(secretPassword);
        }
      }
    }
  });

  it('десять неудач подряд с одного IP не создают десять событий auth.loginFailed', async () => {
    const user = await createUser();
    const ipAddress = `198.51.100.${Math.floor(Math.random() * 254) + 1}`;

    for (let i = 0; i < 10; i++) {
      await expectRejects(async () => {
        await authService.login(user.login, 'НеверныйПароль1!', { ipAddress });
      });
    }

    const failedEvents = await prisma.event.count({ where: { type: 'auth.loginFailed' } });
    // Первая неудача в окне — событие; со 2-й по 5-ю агрегируются молча;
    // 6-я и далее уже упираются в auth.tooManyAttempts на этапе checkLogin
    // (пароль не проверяется вовсе), новых loginFailed не добавляют.
    expect(failedEvents).toBe(1);

    const tooManyEvents = await prisma.event.count({ where: { type: 'auth.tooManyAttempts' } });
    expect(tooManyEvents).toBe(1);
  });

  it('успешные входы лимит попыток не тратят: седьмой верный вход с одного адреса проходит', async () => {
    const user = await createUser();
    const ipAddress = `203.0.113.${Math.floor(Math.random() * 254) + 1}`;

    for (let i = 0; i < 7; i++) {
      await authService.login(user.login, 'Passw0rd!', { ipAddress });
    }

    expect(await prisma.loginAttempt.count({ where: { ipAddress } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(7);
  });

  it('неверный пароль отключённой учётки — auth.invalidCredentials: статус без пароля не раскрывается', async () => {
    const user = await createUser({ isActive: false });

    try {
      await authService.login(user.login, 'НеверныйПароль1!');
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.invalidCredentials');
    }
  });

  it('перебор одной учётки с разных адресов блокирует вход в неё, и верный пароль тоже', async () => {
    const user = await createUser();

    // 10 неудач с 10 адресов: лимит по адресу (5) ни один не исчерпал.
    for (let i = 0; i < 10; i++) {
      await expectRejects(async () => {
        await authService.login(user.login, 'НеверныйПароль1!', { ipAddress: `192.0.2.${i + 1}` });
      });
    }

    try {
      await authService.login(user.login, 'Passw0rd!', { ipAddress: '192.0.2.200' });
      throw new Error('ожидалась блокировка учётки');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.tooManyAttempts');
    }

    const locked = await prisma.event.findMany({ where: { type: 'auth.accountLocked' } });
    expect(locked).toHaveLength(1);
    expect(locked[0]?.userId).toBe(user.id);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it('вход убирает истёкшие сессии, действующие остаются', async () => {
    const user = await createUser();
    const other = await createUser();
    await prisma.session.createMany({
      data: [
        { userId: other.id, tokenHash: 'expired', csrfToken: 'a', expiresAt: new Date(Date.now() - 1000) },
        { userId: other.id, tokenHash: 'alive', csrfToken: 'b', expiresAt: new Date(Date.now() + 60_000) },
      ],
    });

    await authService.login(user.login, 'Passw0rd!');

    const left = await prisma.session.findMany({ where: { userId: other.id }, select: { tokenHash: true } });
    expect(left.map((session) => session.tokenHash)).toEqual(['alive']);
  });

  it('logout пишет auth.logout с актором', async () => {
    const user = await createUser();
    const { sessionId } = await authService.login(user.login, 'Passw0rd!');

    await authService.logout(sessionId, user);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'auth.logout' } });
    expect(event.actorUserId).toBe(user.id);
    expect(event.actorLoginSnapshot).toBe(user.login);
  });
});
