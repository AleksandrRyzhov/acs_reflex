import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { isAppException, type ErrorCode } from '@reflex/shared';
import { PrismaClient, type User } from '../../../generated/prisma/client';
import { PasswordService } from '../auth/password.service';
import { SessionCacheService } from '../auth/session-cache.service';
import { PermissionsService } from '../permissions/permissions.service';
import { UsersRepository } from './users.repository';
import { UsersService } from './users.service';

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

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL не задан — скопируйте .env.example в .env');
    }
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    permissionsService = new PermissionsService(prisma as never);
    sessionCache = new SessionCacheService(prisma as never);
    const repository = new UsersRepository(prisma as never);
    usersService = new UsersService(repository, passwordService, permissionsService, sessionCache);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  afterEach(async () => {
    await prisma.session.deleteMany();
    await prisma.userPermission.deleteMany();
    await prisma.user.deleteMany();
  });

  async function createActor(overrides: Partial<User> = {}): Promise<User> {
    return prisma.user.create({
      data: {
        login: `actor-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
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

  it('главного администратора нельзя изменить, изменить пароль или удалить', async () => {
    const superadmin = await createActor({ isSuperadmin: true });

    await expectAppException(
      usersService.update(superadmin.id, { displayName: 'Взлом' }, superadmin),
      'permission.superadminProtected',
    );
    await expectAppException(
      usersService.changePassword(superadmin.id, { password: 'NewPassw0rd!' }),
      'permission.superadminProtected',
    );
    await expectAppException(usersService.remove(superadmin.id), 'permission.superadminProtected');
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

    await usersService.remove(operator.id);

    expect(await prisma.user.findUnique({ where: { id: operator.id } })).toBeNull();
    expect(await prisma.userPermission.count({ where: { userId: operator.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: operator.id } })).toBe(0);
  });
});
