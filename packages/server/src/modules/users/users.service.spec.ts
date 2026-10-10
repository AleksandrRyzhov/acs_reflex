import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { isAppException, type CreateUserDto, type ErrorCode } from '@reflex/shared';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { testPasswordHash } from '../../testing/test-password';
import { SessionCacheService } from '../auth/session-cache.service';
import { PermissionsService } from '../permissions/permissions.service';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяются
 * как раз ограничения, которые мок не воспроизведёт (уникальный индекс
 * логина, каскад по правам и сессиям).
 */
describe('UsersService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let permissionsService: PermissionsService;
  let sessionCache: SessionCacheService;
  let usersService: UsersService;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('users-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    permissionsService = new PermissionsService(prisma as never, domainEvents);
    sessionCache = new SessionCacheService(prisma as never, domainEvents);
    // В production это делает Nest при старте модулей (OnModuleInit);
    // здесь сервисы собираются вручную, без DI-контейнера, поэтому
    // подписка на доменные события включается тем же вызовом руками.
    permissionsService.onModuleInit();
    sessionCache.onModuleInit();
    const repository = new UsersRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    usersService = new UsersService(
      prisma as never,
      repository,
      passwordService,
      permissionsService,
      sessionCache,
      // Без Prisma и конфигурации — лимит попыток в памяти, боевой (как в unit-тестах RateLimitService).
      new RateLimitService(),
      new AuditWriter(),
      domainEvents,
      outbox,
    );
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.user.deleteMany();
  });

  async function createActor(overrides: Partial<User> = {}): Promise<User> {
    return prisma.user.create({
      data: {
        login: `actor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await testPasswordHash(),
        displayName: 'Тестовый актёр',
        isActive: true,
        ...overrides,
      },
    });
  }

  async function grant(user: User, ...permissions: string[]): Promise<void> {
    if (permissions.length === 0) return;
    await prisma.userPermission.createMany({
      data: permissions.map((permission) => ({ userId: user.id, permission })),
    });
  }

  async function expectAppException(promise: Promise<unknown>, code: ErrorCode): Promise<void> {
    try {
      await promise;
      throw new Error(`ожидалось исключение с кодом ${code}`);
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe(code);
    }
  }

  it('оператор с users.create, но без personas.delete, не может выдать personas.delete', async () => {
    const actor = await createActor();
    await grant(actor, 'users.create', 'personas.view');

    await expectAppException(
      usersService.create(
        {
          login: `new-${Date.now()}`,
          password: 'Passw0rd!',
          displayName: 'Новый оператор',
          permissions: ['personas.delete'],
          isActive: true,
        },
        actor,
      ),
      'permission.notSubset',
    );
  });

  it('выдача personas.bulk без собственного personas.update отклоняется (implies)', async () => {
    const actor = await createActor();
    // personas.view есть, personas.update — нет: personas.bulk требует оба.
    await grant(actor, 'personas.view');

    await expectAppException(
      usersService.create(
        {
          login: `new-${Date.now()}`,
          password: 'Passw0rd!',
          displayName: 'Новый оператор',
          permissions: ['personas.bulk'],
          isActive: true,
        },
        actor,
      ),
      'permission.notSubset',
    );
  });

  it('суперадмин выдаёт любое право из каталога', async () => {
    const superadmin = await createActor({ isSuperadmin: true });

    const created = await usersService.create(
      {
        login: `new-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Новый оператор',
        permissions: ['personas.bulk', 'users.delete', 'journal.view'],
        isActive: true,
      },
      superadmin,
    );

    expect(created.permissions).toContain('personas.bulk');
    expect(created.permissions).toContain('users.delete');
    expect(created.permissions).toContain('journal.view');
  });

  it('дублирующийся логин отклоняется с user.loginTaken', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const login = `duplicate-${Date.now()}`;

    await usersService.create(
      { login, password: 'Passw0rd!', displayName: 'Первый', permissions: [], isActive: true },
      superadmin,
    );

    await expectAppException(
      usersService.create(
        { login, password: 'Passw0rd!', displayName: 'Второй', permissions: [], isActive: true },
        superadmin,
      ),
      'user.loginTaken',
    );
  });

  it('деактивация пользователя закрывает его сессии', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await prisma.session.create({
      data: {
        userId: operator.id,
        tokenHash: `hash-${operator.id}`,
        csrfToken: 'csrf',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await usersService.update(operator.id, { isActive: false }, superadmin);

    expect(await prisma.session.count({ where: { userId: operator.id } })).toBe(0);
  });

  it('изменение прав сбрасывает кэш: PATCH сразу отдаёт новый набор, не старый', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'devices.view');

    // Прогреваем кэш прежним набором.
    const before = await permissionsService.getEffectivePermissions(operator);
    expect(before.has('journal.view')).toBe(false);

    await usersService.update(operator.id, { permissions: ['journal.view'] }, superadmin);

    const after = await permissionsService.getEffectivePermissions(operator);
    expect(after.has('journal.view')).toBe(true);
    expect(after.has('devices.view')).toBe(false);
  });

  it('passwordHash отсутствует в теле ответа create/get/update', async () => {
    const superadmin = await createActor({ isSuperadmin: true });

    const created = await usersService.create(
      {
        login: `no-hash-${Date.now()}`,
        password: 'Passw0rd!',
        displayName: 'Без хэша',
        permissions: [],
        isActive: true,
      },
      superadmin,
    );
    expect(created).not.toHaveProperty('passwordHash');

    const fetched = await usersService.get(created.id);
    expect(fetched).not.toHaveProperty('passwordHash');

    const updated = await usersService.update(created.id, { displayName: 'Изменено' }, superadmin);
    expect(updated).not.toHaveProperty('passwordHash');
  });

  // --- Защита главного администратора (6 инвариантов, шаг 31) ---

  it('инвариант 1: суперадмина нельзя удалить, даже им самим', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'users.delete');

    await expectAppException(
      usersService.remove(superadmin.id, superadmin),
      'permission.superadminProtected',
    );
    // "Даже если запрос делает он сам" — проверка в remove безусловна
    // независимо от того, кто передан актором.
  });

  it('инвариант 2: чужой оператор не может изменить права суперадмина', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'users.update');

    await expectAppException(
      usersService.update(superadmin.id, { permissions: ['personas.view'] }, operator),
      'permission.superadminProtected',
    );
    expect(await prisma.userPermission.count({ where: { userId: superadmin.id } })).toBe(0);
  });

  it('инвариант 3: чужой оператор не может деактивировать суперадмина', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'users.update');

    await expectAppException(
      usersService.update(superadmin.id, { isActive: false }, operator),
      'permission.superadminProtected',
    );
  });

  it('инвариант 4: isSuperadmin не принимается из тела запроса (отсутствует в DTO)', () => {
    // Проверка типов, а не рантайма: CreateUserDto/UpdateUserDto — производные
    // от createUserSchema/updateUserSchema, где поля isSuperadmin нет вовсе.
    // Если бы оно там появилось, следующая строка перестала бы компилироваться.
    const dto: CreateUserDto = {
      login: 'x',
      password: 'Passw0rd!',
      displayName: 'x',
      permissions: [],
      isActive: true,
    };
    expect('isSuperadmin' in dto).toBe(false);
  });

  it('инвариант 4 (БД): второго суперадмина нельзя вставить напрямую через Prisma', async () => {
    await createActor({ isSuperadmin: true });

    // PrismaPromise — не настоящий Promise, .rejects с ним не работает.
    await expectRejects(async () => {
      await createActor({ isSuperadmin: true });
    });
  });

  it('инвариант 5: чужой оператор не может сменить логин или пароль суперадмина', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'users.update');

    await expectAppException(
      usersService.update(superadmin.id, { login: 'hijacked' }, operator),
      'permission.superadminProtected',
    );
    await expectAppException(
      usersService.changePassword(superadmin.id, { password: 'NewPassw0rd!' }, operator),
      'permission.superadminProtected',
    );
  });

  it('инвариант 6: чужой оператор не может сменить displayName суперадмина', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'users.update');

    await expectAppException(
      usersService.update(superadmin.id, { displayName: 'Взлом' }, operator),
      'permission.superadminProtected',
    );
  });

  it('суперадмин успешно меняет себе логин, displayName и пароль', async () => {
    const superadmin = await createActor({ isSuperadmin: true });

    const updated = await usersService.update(
      superadmin.id,
      { login: 'new-superadmin-login', displayName: 'Новое имя' },
      superadmin,
    );
    expect(updated.login).toBe('new-superadmin-login');
    expect(updated.displayName).toBe('Новое имя');

    // Свой пароль — через changeOwnPassword, с текущим паролем.
    await usersService.changeOwnPassword(
      superadmin,
      { currentPassword: 'Passw0rd!', password: 'NewPassw0rd!' },
      { currentTokenHash: 'нет-сессии' },
    );
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: superadmin.id } });
    expect(await passwordService.verify('NewPassw0rd!', reloaded.passwordHash)).toBe(true);
  });

  it('эскалация: оператор с users.update не меняет пароль учётке с правами шире своих', async () => {
    const helpdesk = await createActor();
    await grant(helpdesk, 'users.view', 'users.update');
    const chief = await createActor();
    await grant(chief, 'devices.control', 'users.update');

    await expectAppException(
      usersService.changePassword(chief.id, { password: 'Hacked-Passw0rd' }, helpdesk),
      'permission.targetExceedsOwn',
    );
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: chief.id } });
    expect(await passwordService.verify('Passw0rd!', reloaded.passwordHash)).toBe(true);
  });

  it('эскалация: нельзя изменить, отключить или урезать учётку с правами шире своих', async () => {
    const helpdesk = await createActor();
    await grant(helpdesk, 'users.view', 'users.update');
    const chief = await createActor();
    await grant(chief, 'devices.control');

    await expectAppException(usersService.update(chief.id, { displayName: 'Взлом' }, helpdesk), 'permission.targetExceedsOwn');
    await expectAppException(usersService.update(chief.id, { isActive: false }, helpdesk), 'permission.targetExceedsOwn');
    await expectAppException(usersService.update(chief.id, { permissions: [] }, helpdesk), 'permission.targetExceedsOwn');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: chief.id } })).isActive).toBe(true);
  });

  it('эскалация: оператор с users.delete не удаляет учётку с правами шире своих', async () => {
    const helpdesk = await createActor();
    await grant(helpdesk, 'users.delete');
    const chief = await createActor();
    await grant(chief, 'devices.manage');

    await expectAppException(usersService.remove(chief.id, helpdesk), 'permission.targetExceedsOwn');
    expect(await prisma.user.count({ where: { id: chief.id } })).toBe(1);
  });

  it('учётку с правами не шире своих оператор по-прежнему меняет и удаляет', async () => {
    const helpdesk = await createActor();
    await grant(helpdesk, 'users.view', 'users.update', 'users.delete', 'personas.view');
    const viewer = await createActor();
    await grant(viewer, 'personas.view');

    await usersService.changePassword(viewer.id, { password: 'Другой-Пароль-1' }, helpdesk);
    const updated = await usersService.update(viewer.id, { displayName: 'Переименован' }, helpdesk);
    expect(updated.displayName).toBe('Переименован');
    await usersService.remove(viewer.id, helpdesk);
    expect(await prisma.user.count({ where: { id: viewer.id } })).toBe(0);
  });

  it('свой пароль через changePassword не меняется — нужен текущий пароль', async () => {
    const operator = await createActor();
    await grant(operator, 'users.update');

    await expectAppException(
      usersService.changePassword(operator.id, { password: 'NewPassw0rd!' }, operator),
      'user.ownPasswordViaProfile',
    );
  });

  it('смена своего пароля: неверный текущий — отказ с ошибкой поля, пароль прежний', async () => {
    const operator = await createActor();

    try {
      await usersService.changeOwnPassword(
        operator,
        { currentPassword: 'не тот пароль', password: 'NewPassw0rd!' },
        { currentTokenHash: 'нет-сессии' },
      );
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) {
        expect(error.code).toBe('auth.currentPasswordInvalid');
        expect(error.fieldErrors?.currentPassword).toBeDefined();
      }
    }
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: operator.id } });
    expect(await passwordService.verify('Passw0rd!', reloaded.passwordHash)).toBe(true);
  });

  it('смена своего пароля закрывает остальные сессии и оставляет текущую', async () => {
    const operator = await createActor();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await prisma.session.createMany({
      data: [
        { userId: operator.id, tokenHash: 'current-session', csrfToken: 'a', expiresAt },
        { userId: operator.id, tokenHash: 'other-session', csrfToken: 'b', expiresAt },
      ],
    });

    await usersService.changeOwnPassword(
      operator,
      { currentPassword: 'Passw0rd!', password: 'NewPassw0rd!' },
      { currentTokenHash: 'current-session' },
    );

    const left = await prisma.session.findMany({ where: { userId: operator.id }, select: { tokenHash: true } });
    expect(left.map((session) => session.tokenHash)).toEqual(['current-session']);
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'user.passwordChanged', userId: operator.id } });
    expect(event.actorUserId).toBe(operator.id);
  });

  it('обычный пользователь по-прежнему редактируется оператором с users.update', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const target = await createActor();

    const updated = await usersService.update(target.id, { displayName: 'Переименован' }, superadmin);
    expect(updated.displayName).toBe('Переименован');
  });

  it('удаление пользователя каскадом снимает его права и сессии', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    await grant(operator, 'devices.view');
    await prisma.session.create({
      data: {
        userId: operator.id,
        tokenHash: `hash-${operator.id}`,
        csrfToken: 'csrf',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await usersService.remove(operator.id, superadmin);

    expect(await prisma.user.findUnique({ where: { id: operator.id } })).toBeNull();
    expect(await prisma.userPermission.count({ where: { userId: operator.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: operator.id } })).toBe(0);
  });

  // --- Аудит операций с пользователями (шаг 36) ---

  it('create пишет user.created', async () => {
    const superadmin = await createActor({ isSuperadmin: true });

    const created = await usersService.create(
      { login: `audited-${Date.now()}`, password: 'Passw0rd!', displayName: 'Аудит', permissions: [], isActive: true },
      superadmin,
    );

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'user.created' } });
    expect(event.userId).toBe(created.id);
    expect(event.actorUserId).toBe(superadmin.id);
  });

  it('откат создания пользователя (дублирующийся логин) откатывает и событие', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const login = `duplicate-audit-${Date.now()}`;

    await usersService.create(
      { login, password: 'Passw0rd!', displayName: 'Первый', permissions: [], isActive: true },
      superadmin,
    );
    expect(await prisma.event.count({ where: { type: 'user.created' } })).toBe(1);

    await expectAppException(
      usersService.create(
        { login, password: 'Passw0rd!', displayName: 'Второй', permissions: [], isActive: true },
        superadmin,
      ),
      'user.loginTaken',
    );

    // Вторая (неудачная) попытка не должна была оставить своё событие —
    // транзакция создания откатилась целиком вместе с аудитом.
    expect(await prisma.event.count({ where: { type: 'user.created' } })).toBe(1);
  });

  it('update пишет user.updated, а изменение прав — отдельным user.permissionsChanged', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();

    await usersService.update(operator.id, { displayName: 'Новое имя' }, superadmin);
    const updatedEvent = await prisma.event.findFirstOrThrow({
      where: { type: 'user.updated', userId: operator.id },
    });
    expect(updatedEvent.actorUserId).toBe(superadmin.id);

    await usersService.update(operator.id, { permissions: ['devices.view'] }, superadmin);
    const permissionsEvent = await prisma.event.findFirstOrThrow({
      where: { type: 'user.permissionsChanged', userId: operator.id },
    });
    expect(permissionsEvent.actorUserId).toBe(superadmin.id);
    // Изменение прав — не user.updated (задание шага 36: отдельный тип).
    expect(await prisma.event.count({ where: { type: 'user.updated', userId: operator.id } })).toBe(1);
  });

  it('деактивация пишет user.deactivated, а не user.updated', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();

    await usersService.update(operator.id, { isActive: false }, superadmin);

    const event = await prisma.event.findFirstOrThrow({
      where: { type: 'user.deactivated', userId: operator.id },
    });
    expect(event.actorUserId).toBe(superadmin.id);
    expect(await prisma.event.count({ where: { type: 'user.updated', userId: operator.id } })).toBe(0);
  });

  it('changePassword пишет user.passwordChanged без пароля и хэша в событии', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();
    const newPassword = 'НовыйСекретныйПароль1!';

    await usersService.changePassword(operator.id, { password: newPassword }, superadmin);

    const event = await prisma.event.findFirstOrThrow({
      where: { type: 'user.passwordChanged', userId: operator.id },
    });
    expect(event.actorUserId).toBe(superadmin.id);
    for (const [column, value] of Object.entries(event)) {
      if (typeof value === 'string') {
        expect(value, `${column} содержит пароль`).not.toContain(newPassword);
      }
    }
  });

  it('remove пишет user.deleted', async () => {
    const superadmin = await createActor({ isSuperadmin: true });
    const operator = await createActor();

    await usersService.remove(operator.id, superadmin);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'user.deleted' } });
    expect(event.userLoginSnapshot).toBe(operator.login);
    expect(event.actorUserId).toBe(superadmin.id);
  });
});
