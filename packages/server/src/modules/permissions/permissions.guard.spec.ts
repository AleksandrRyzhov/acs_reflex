import { describe, expect, it } from 'bun:test';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isAppException, type Permission } from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { PermissionsGuard } from './permissions.guard';
import type { PermissionsService } from './permissions.service';
import { REQUIRE_PERMISSIONS, RequirePermissions } from './require-permissions.decorator';

/**
 * Unit-тест: PermissionsService подменяется заглушкой, БД не нужна —
 * guard проверяет только сравнение метаданных с эффективными правами.
 */
describe('PermissionsGuard', () => {
  function fakeUser(overrides: Partial<User> = {}): User {
    return { id: 'user-1', isSuperadmin: false, ...overrides } as User;
  }

  function fakePermissionsService(effective: ReadonlySet<Permission>): PermissionsService {
    return {
      getEffectivePermissions: async () => effective,
    } as unknown as PermissionsService;
  }

  function contextWithMetadata(
    required: Permission[] | undefined,
    request: Partial<AuthenticatedRequest>,
    classMetadata?: Permission[],
  ): ExecutionContext {
    class TestController {}
    const handler = function handler() {};
    if (required !== undefined) {
      Reflect.defineMetadata(REQUIRE_PERMISSIONS, required, handler);
    }
    if (classMetadata !== undefined) {
      Reflect.defineMetadata(REQUIRE_PERMISSIONS, classMetadata, TestController);
    }

    return {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => handler,
      getClass: () => TestController,
    } as unknown as ExecutionContext;
  }

  it('пользователь со всеми требуемыми правами проходит', async () => {
    const guard = new PermissionsGuard(
      fakePermissionsService(new Set(['personas.view', 'personas.update'])),
      new Reflector(),
    );
    const context = contextWithMetadata(['personas.view', 'personas.update'], {
      user: fakeUser(),
    });

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('при нехватке хотя бы одного из нескольких прав — permission.denied со статусом 403', async () => {
    const guard = new PermissionsGuard(
      fakePermissionsService(new Set(['personas.view'])),
      new Reflector(),
    );
    const context = contextWithMetadata(['personas.view', 'personas.update'], {
      user: fakeUser(),
    });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) {
        expect(error.code).toBe('permission.denied');
        expect(error.status).toBe(403);
      }
    }
  });

  it('право, выданное через implies, засчитывается (personas.bulk даёт personas.view)', async () => {
    const guard = new PermissionsGuard(
      fakePermissionsService(new Set(['personas.bulk', 'personas.view', 'personas.update'])),
      new Reflector(),
    );
    const context = contextWithMetadata(['personas.view'], { user: fakeUser() });

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('суперадмин проходит любую проверку', async () => {
    const guard = new PermissionsGuard(
      fakePermissionsService(new Set(['users.view', 'users.create', 'users.update', 'users.delete'])),
      new Reflector(),
    );
    const context = contextWithMetadata(['users.delete'], { user: fakeUser({ isSuperadmin: true }) });

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('эндпоинт без @RequirePermissions отклоняется с permission.denied', async () => {
    const guard = new PermissionsGuard(fakePermissionsService(new Set(['personas.view'])), new Reflector());
    const context = contextWithMetadata(undefined, { user: fakeUser() });

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('permission.denied');
    }
  });

  it('запрос без request.user отклоняется с auth.sessionExpired', async () => {
    const guard = new PermissionsGuard(fakePermissionsService(new Set()), new Reflector());
    const context = contextWithMetadata(['personas.view'], {});

    try {
      await guard.canActivate(context);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('auth.sessionExpired');
    }
  });

  it('декоратор на классе действует на методы, декоратор на методе перекрывает классовый', async () => {
    const guard = new PermissionsGuard(
      fakePermissionsService(new Set(['personas.view'])),
      new Reflector(),
    );

    // Только классовые метаданные (personas.view) — пользователь проходит.
    const classOnly = contextWithMetadata(undefined, { user: fakeUser() }, ['personas.view']);
    expect(await guard.canActivate(classOnly)).toBe(true);

    // Метод переопределяет класс на право, которого у пользователя нет.
    const methodOverride = contextWithMetadata(['users.view'], { user: fakeUser() }, [
      'personas.view',
    ]);
    try {
      await guard.canActivate(methodOverride);
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('permission.denied');
    }
  });

  it('декоратор RequirePermissions кладёт переданные права в метаданные', () => {
    class Controller {
      @RequirePermissions('personas.view', 'personas.update')
      method() {}
    }

    const metadata = Reflect.getMetadata(REQUIRE_PERMISSIONS, Controller.prototype.method);
    expect(metadata).toEqual(['personas.view', 'personas.update']);
  });
});
