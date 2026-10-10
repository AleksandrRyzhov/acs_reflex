import { Injectable } from '@nestjs/common';
import { isPermission, type CreateUserDto, type Permission, type UpdateUserDto } from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import type { PrismaLike } from '../../database/transaction.types';

/** Пользователь вместе с плоским списком выданных ему прав (без раскрытия по implies). */
export interface UserWithPermissions extends User {
  permissions: Permission[];
}

/**
 * Доступ к таблицам users / user_permissions.
 *
 * Методы принимают `PrismaLike` первым параметром, а не берут `this.prisma`:
 * границу транзакции (и её видит `AuditWriter`) задаёт вызывающий сервис —
 * см. «Транзакции и аудит» в `docs/PATTERNS.md`.
 */
@Injectable()
export class UsersRepository {
  async findAll(db: PrismaLike): Promise<User[]> {
    return db.user.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async findById(db: PrismaLike, id: string): Promise<UserWithPermissions | null> {
    const user = await db.user.findUnique({
      where: { id },
      include: { permissions: { select: { permission: true } } },
    });
    if (!user) return null;

    return toUserWithPermissions(user);
  }

  /**
   * Создаёт пользователя вместе с его правами: учётка без прав,
   * появившаяся из-за сбоя на втором запросе, — рабочий пользователь
   * с неопределённым доступом, поэтому оба запроса обязаны попасть
   * в одну транзакцию вызывающего сервиса.
   */
  async createWithPermissions(
    db: PrismaLike,
    data: Pick<CreateUserDto, 'displayName' | 'isActive'> & { login: string; passwordHash: string },
    permissions: readonly Permission[],
    createdById: string | null,
  ): Promise<User> {
    const user = await db.user.create({
      data: {
        login: data.login,
        passwordHash: data.passwordHash,
        displayName: data.displayName,
        isActive: data.isActive,
        createdById,
      },
    });

    if (permissions.length > 0) {
      await db.userPermission.createMany({
        data: permissions.map((permission) => ({ userId: user.id, permission })),
      });
    }

    return user;
  }

  /**
   * Изменяет данные пользователя и (если переданы) целиком перезаписывает
   * его права. Права перезаписываются целиком (deleteMany + createMany),
   * а не дельтой: дельта — лишний код с теми же гонками.
   */
  async updateWithPermissions(
    db: PrismaLike,
    id: string,
    data: Partial<Pick<UpdateUserDto, 'login' | 'displayName' | 'isActive'>>,
    permissions: readonly Permission[] | undefined,
  ): Promise<User> {
    const user = await db.user.update({ where: { id }, data });

    if (permissions !== undefined) {
      await db.userPermission.deleteMany({ where: { userId: id } });
      if (permissions.length > 0) {
        await db.userPermission.createMany({
          data: permissions.map((permission) => ({ userId: id, permission })),
        });
      }
    }

    return user;
  }

  async updatePasswordHash(db: PrismaLike, id: string, passwordHash: string): Promise<void> {
    await db.user.update({ where: { id }, data: { passwordHash } });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    // UserPermission и Session удаляются каскадом (onDelete: Cascade).
    await db.user.delete({ where: { id } });
  }

  /**
   * Хэши токенов активных сессий пользователя — нужны, чтобы сбросить
   * SessionCacheService поштучно (он кэширует по tokenHash, не по userId)
   * перед тем, как сессии удалятся из БД.
   */
  async findSessionTokenHashes(db: PrismaLike, userId: string): Promise<string[]> {
    const sessions = await db.session.findMany({
      where: { userId },
      select: { tokenHash: true },
    });
    return sessions.map((session) => session.tokenHash);
  }

  /** Закрывает все сессии пользователя. */
  async deleteSessions(db: PrismaLike, userId: string): Promise<void> {
    await db.session.deleteMany({ where: { userId } });
  }

  /** Закрывает все сессии пользователя, кроме одной — той, из которой он сменил свой пароль. */
  async deleteSessionsExcept(db: PrismaLike, userId: string, keepTokenHash: string): Promise<void> {
    await db.session.deleteMany({ where: { userId, tokenHash: { not: keepTokenHash } } });
  }
}

function toUserWithPermissions(
  user: User & { permissions: { permission: string }[] },
): UserWithPermissions {
  const { permissions, ...rest } = user;
  return {
    ...rest,
    // Строки уже валидировались при записи (createUserSchema/updateUserSchema),
    // но каталог мог измениться между версиями (право выпилили) — отбрасываем
    // неизвестные, как и expandPermissions в PermissionsService, а не отдаём
    // клиенту то, чего в текущем каталоге уже нет.
    permissions: permissions.map((row) => row.permission).filter(isPermission),
  };
}
