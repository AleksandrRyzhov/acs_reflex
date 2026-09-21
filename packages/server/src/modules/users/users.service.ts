import { Injectable } from '@nestjs/common';
import {
  AppException,
  findExcessPermissions,
  type ChangePasswordDto,
  type CreateUserDto,
  type Permission,
  type UpdateUserDto,
  type UserDetail,
  type UserListItem,
} from '@reflex/shared';
import { Prisma, type User } from '../../../generated/prisma/client';
import { PasswordService } from '../auth/password.service';
import { SessionCacheService } from '../auth/session-cache.service';
import { PermissionsService } from '../permissions/permissions.service';
import { UsersRepository } from './users.repository';

/** Уникальный индекс Postgres, который нарушается при повторном логине. */
const UNIQUE_VIOLATION = 'P2002';

@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly passwords: PasswordService,
    private readonly permissionsService: PermissionsService,
    private readonly sessionCache: SessionCacheService,
  ) {}

  async list(): Promise<UserListItem[]> {
    const users = await this.repository.findAll();
    return users.map(toListItem);
  }

  async get(id: string): Promise<UserDetail> {
    const user = await this.repository.findById(id);
    if (!user) throw new AppException('common.notFound');
    return toDetail(user);
  }

  /**
   * Создаёт оператора вместе с его правами.
   *
   * `actor` — тот, кто создаёт: его эффективные права ограничивают,
   * что можно выдать (иначе любой, кто умеет создавать пользователей,
   * повысил бы себе привилегии через подставную учётку).
   */
  async create(dto: CreateUserDto, actor: User): Promise<UserDetail> {
    await this.assertPermissionsGrantable(dto.permissions, actor);

    const passwordHash = await this.passwords.hash(dto.password);

    const user = await this.wrapUniqueViolation(dto.login, () =>
      this.repository.createWithPermissions(
        { login: dto.login, passwordHash, displayName: dto.displayName, isActive: dto.isActive },
        dto.permissions,
        actor.id,
      ),
    );

    return this.get(user.id);
  }

  /**
   * Изменяет оператора.
   *
   * Суперадмина может менять только он сам (логин, пароль, displayName) —
   * см. assertSuperadminNotTouched. Его права всё равно не хранятся
   * строками и не редактируются, а `isSuperadmin` через API выставить
   * нельзя в принципе — этого схема не позволяет.
   */
  async update(id: string, dto: UpdateUserDto, actor: User): Promise<UserDetail> {
    const existing = await this.repository.findById(id);
    if (!existing) throw new AppException('common.notFound');
    this.assertSuperadminNotTouched(actor, existing);

    if (dto.permissions !== undefined) {
      await this.assertPermissionsGrantable(dto.permissions, actor);
    }

    const { permissions, ...rest } = dto;

    await this.wrapUniqueViolation(dto.login ?? existing.login, () =>
      this.repository.updateWithPermissions(id, rest, permissions),
    );

    // Отзыв прав должен действовать немедленно, а не через TTL кэша.
    if (permissions !== undefined) {
      this.permissionsService.invalidate(id);
    }

    // Отключённый оператор обязан терять доступ немедленно — ради этого
    // в проекте серверные сессии, а не JWT.
    if (dto.isActive === false) {
      await this.terminateSessions(id);
    }

    return this.get(id);
  }

  async changePassword(id: string, dto: ChangePasswordDto, actor: User): Promise<void> {
    const existing = await this.repository.findById(id);
    if (!existing) throw new AppException('common.notFound');
    this.assertSuperadminNotTouched(actor, existing);

    const passwordHash = await this.passwords.hash(dto.password);
    await this.repository.updatePasswordHash(id, passwordHash);
    // Смена пароля обязана обесценить уже открытые сессии немедленно.
    await this.terminateSessions(id);
  }

  async remove(id: string): Promise<void> {
    const existing = await this.repository.findById(id);
    if (!existing) throw new AppException('common.notFound');
    // Удаление суперадмина запрещено безусловно, даже ему самому:
    // отключённый или удалённый суперадмин при отсутствии других
    // администраторов оставляет систему без администратора вовсе.
    if (existing.isSuperadmin) {
      throw new AppException('permission.superadminProtected');
    }

    // Сессии закрываются до удаления пользователя: после физического
    // delete строки user уже нет, найти их по userId станет нельзя
    // (хотя каскад и так их удалит) — а инвалидация кэша сессий должна
    // произойти в любом случае.
    await this.terminateSessions(id);
    await this.repository.deleteById(id);
  }

  /**
   * Защита главного администратора от чужого вмешательства (5 инвариантов
   * из 6 — шестой, запрет удаления, проверяется прямо в remove, потому что
   * действует безусловно, даже для самого суперадмина).
   *
   * Собрана в одном месте, а не рассыпана по методам контроллера/сервиса:
   * разрозненные проверки — способ однажды забыть одну из них.
   *
   * Правило одно и то же для любого поля (права, isActive, login,
   * displayName, пароль): карточку суперадмина редактирует только он сам,
   * весь update — целиком под запретом для остальных. Суперадмин не
   * защищён от собственных действий — он может сменить себе логин, пароль
   * и displayName.
   */
  private assertSuperadminNotTouched(actor: User, target: User): void {
    if (!target.isSuperadmin) return;
    if (actor.id === target.id) return;

    throw new AppException('permission.superadminProtected');
  }

  /**
   * Проверяет, что выдаваемые права не выходят за пределы эффективных
   * прав `actor`, с учётом `implies` (выдача `personas.bulk` без
   * собственного `personas.update` тоже отклоняется — bulk тянет
   * update за собой).
   */
  private async assertPermissionsGrantable(
    permissions: readonly Permission[],
    actor: User,
  ): Promise<void> {
    const available = await this.permissionsService.getEffectivePermissions(actor);
    const excess = findExcessPermissions(permissions, available);
    if (excess.length > 0) {
      throw new AppException('permission.notSubset', { permissions: excess.join(', ') });
    }
  }

  /**
   * Закрывает все сессии пользователя и сбрасывает их из SessionCacheService.
   *
   * Кэш хранится по tokenHash, а не по userId, поэтому хэши нужно
   * прочитать до удаления строк — иначе до 5 минут (CACHE_TTL_MS) отключённый
   * оператор мог бы продолжать работать по уже закэшированной сессии.
   */
  private async terminateSessions(userId: string): Promise<void> {
    const tokenHashes = await this.repository.findSessionTokenHashes(userId);
    await this.repository.deleteSessions(userId);
    tokenHashes.forEach((tokenHash) => this.sessionCache.invalidateCache(tokenHash));
  }

  /**
   * Переводит нарушение уникального индекса логина в доменную ошибку.
   * Сырую ошибку Prisma наружу отдавать нельзя — у неё нет ни кода
   * из реестра, ни текста для пользователя.
   */
  private async wrapUniqueViolation<T>(login: string, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === UNIQUE_VIOLATION
      ) {
        throw new AppException('user.loginTaken', { login }, { cause: error });
      }
      throw error;
    }
  }
}

function toListItem(user: User): UserListItem {
  return {
    id: user.id,
    login: user.login,
    displayName: user.displayName,
    isSuperadmin: user.isSuperadmin,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  };
}

function toDetail(user: User & { permissions: Permission[] }): UserDetail {
  return { ...toListItem(user), permissions: [...user.permissions].sort() };
}
