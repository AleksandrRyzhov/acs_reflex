import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { ALL_PERMISSIONS } from '@reflex/shared';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { PermissionsService } from './permissions.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается —
 * проверяются в том числе ограничения самой СУБД (каскад по пользователю).
 */
describe('PermissionsService', () => {
  let prisma: PrismaClient;
  let permissions: PermissionsService;
  let domainEvents: DomainEventsService;
  let database: IsolatedPrisma;

  beforeAll(async () => {
    // Своя схема Postgres: afterEach чистит пользователей целиком,
    // и в общей схеме это сносило бы данные параллельных файлов.
    database = await createIsolatedPrisma('permissions-service');
    prisma = database.prisma;
    domainEvents = new DomainEventsService();
    permissions = new PermissionsService(prisma as never, domainEvents);
    permissions.onModuleInit();
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.userPermission.deleteMany();
    await prisma.user.deleteMany();
  });

  async function createUser(overrides: Partial<User> = {}): Promise<User> {
    return prisma.user.create({
      data: {
        login: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        // Хэш здесь неважен: сервис прав пароль не трогает.
        passwordHash: 'not-used-in-this-test',
        displayName: 'Тестовый оператор',
        isActive: true,
        ...overrides,
      },
    });
  }

  async function grant(user: User, ...granted: string[]): Promise<void> {
    await prisma.userPermission.createMany({
      data: granted.map((permission) => ({ userId: user.id, permission })),
    });
  }

  it('отдаёт права пользователя вместе с подразумеваемыми', async () => {
    const user = await createUser();
    await grant(user, 'personas.bulk');

    const effective = await permissions.getEffectivePermissions(user);

    expect(effective).toContain('personas.bulk');
    expect(effective).toContain('personas.update');
    expect(effective).toContain('personas.view');
  });

  it('у пользователя без выданных прав набор пуст', async () => {
    const user = await createUser();

    expect((await permissions.getEffectivePermissions(user)).size).toBe(0);
  });

  it('суперадмин имеет все права каталога, не имея ни одной строки в user_permissions', async () => {
    const superadmin = await createUser({ isSuperadmin: true });

    const effective = await permissions.getEffectivePermissions(superadmin);

    expect(effective.size).toBe(ALL_PERMISSIONS.length);
    for (const permission of ALL_PERMISSIONS) {
      expect(effective, permission).toContain(permission);
    }
    expect(await prisma.userPermission.count({ where: { userId: superadmin.id } })).toBe(0);
  });

  it('has учитывает подразумеваемые права', async () => {
    const user = await createUser();
    await grant(user, 'users.create');

    expect(await permissions.has(user, 'users.view')).toBe(true);
    expect(await permissions.has(user, 'users.delete')).toBe(false);
  });

  it('удаление пользователя каскадом удаляет его права', async () => {
    const user = await createUser();
    await grant(user, 'devices.view');

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.userPermission.count({ where: { userId: user.id } })).toBe(0);
  });

  it('invalidate заставляет перечитать права из БД', async () => {
    const user = await createUser();
    await grant(user, 'devices.view');

    // Прогреваем кэш, затем меняем права в обход сервиса.
    expect(await permissions.has(user, 'journal.view')).toBe(false);
    await grant(user, 'journal.view');

    // Без сброса кэша отзыв и выдача прав действовали бы только через TTL.
    expect(await permissions.has(user, 'journal.view')).toBe(false);
    permissions.invalidate(user.id);
    expect(await permissions.has(user, 'journal.view')).toBe(true);
  });

  it('право, отсутствующее в каталоге, не ломает выдачу и не попадает в результат', async () => {
    const user = await createUser();
    await grant(user, 'devices.view', 'legacy.removedPermission');

    const effective = await permissions.getEffectivePermissions(user);

    expect(effective).toEqual(new Set(['devices.view']));
  });

  it('подписан на user.permissionsChanged: эмиссия события сбрасывает кэш (шаг 37)', async () => {
    const user = await createUser();
    await grant(user, 'devices.view');

    expect(await permissions.has(user, 'journal.view')).toBe(false);
    await grant(user, 'journal.view');
    expect(await permissions.has(user, 'journal.view')).toBe(false);

    domainEvents.emit('user.permissionsChanged', { userId: user.id });

    expect(await permissions.has(user, 'journal.view')).toBe(true);
  });
});
