import { Injectable } from '@nestjs/common';
import { isPermission, type CreateUserDto, type Permission, type UpdateUserDto } from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** Пользователь вместе с плоским списком выданных ему прав (без раскрытия по implies). */
export interface UserWithPermissions extends User {
  permissions: Permission[];
}

/**
 * Доступ к таблицам users / user_permissions.
 *
 * У пользователей нет soft-delete (в отличие от персон), поэтому
 * репозиторий здесь не обязателен по правилу «мягкое удаление —
 * только через репозиторий», но структура модуля по `_PATTERNS.md`
 * держит Prisma-запросы отдельно от контроллера и бизнес-логики.
 */
@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<User[]> {
    return this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async findById(id: string): Promise<UserWithPermissions | null> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { permissions: { select: { permission: true } } },
    });
    if (!user) return null;

    return toUserWithPermissions(user);
  }

  /**
   * Создаёт пользователя вместе с его правами одной транзакцией:
   * учётка без прав, появившаяся из-за сбоя на втором запросе, —
   * рабочий пользователь с неопределённым доступом.
   */
  async createWithPermissions(
    data: Pick<CreateUserDto, 'displayName' | 'isActive'> & { login: string; passwordHash: string },
    permissions: readonly Permission[],
    createdById: string | null,
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          login: data.login,
          passwordHash: data.passwordHash,
          displayName: data.displayName,
          isActive: data.isActive,
          createdById,
        },
      });

      if (permissions.length > 0) {
        await tx.userPermission.createMany({
          data: permissions.map((permission) => ({ userId: user.id, permission })),
        });
      }

      return user;
    });
  }

  /**
   * Изменяет данные пользователя и (если переданы) целиком перезаписывает
   * его права — одной транзакцией. Права перезаписываются целиком
   * (deleteMany + createMany), а не дельтой: дельта — лишний код с теми
   * же гонками.
   */
  async updateWithPermissions(
    id: string,
    data: Partial<Pick<UpdateUserDto, 'login' | 'displayName' | 'isActive'>>,
    permissions: readonly Permission[] | undefined,
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data });

      if (permissions !== undefined) {
        await tx.userPermission.deleteMany({ where: { userId: id } });
        if (permissions.length > 0) {
          await tx.userPermission.createMany({
            data: permissions.map((permission) => ({ userId: id, permission })),
          });
        }
      }

      return user;
    });
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  async deleteById(id: string): Promise<void> {
    // UserPermission и Session удаляются каскадом (onDelete: Cascade).
    await this.prisma.user.delete({ where: { id } });
  }

  /**
   * Хэши токенов активных сессий пользователя — нужны, чтобы сбросить
   * SessionCacheService поштучно (он кэширует по tokenHash, не по userId)
   * перед тем, как сессии удалятся из БД.
   */
  async findSessionTokenHashes(userId: string): Promise<string[]> {
    const sessions = await this.prisma.session.findMany({
      where: { userId },
      select: { tokenHash: true },
    });
    return sessions.map((session) => session.tokenHash);
  }

  /** Закрывает все сессии пользователя. */
  async deleteSessions(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId } });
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
