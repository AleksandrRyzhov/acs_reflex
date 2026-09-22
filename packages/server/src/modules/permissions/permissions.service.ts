import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ALL_PERMISSIONS, expandPermissions, type Permission } from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { DomainEventsService, type Unsubscribe } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';

/**
 * Тот же TTL, что и у кэша сессий: права читаются на каждый защищённый
 * запрос, а меняются редко — раз в дни. Пять минут держат нагрузку на БД
 * близкой к нулю, а мгновенный отзыв обеспечивает invalidate, а не истечение.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  permissions: ReadonlySet<Permission>;
  cachedAt: number;
}

/**
 * Эффективные права пользователя — единственный источник для guard-ов и сервисов.
 *
 * «Эффективные» значит: строки из user_permissions, раскрытые по implies
 * (право изменять запись бессмысленно без права её видеть). Сам каталог
 * живёт в shared и здесь не дублируется.
 */
@Injectable()
export class PermissionsService implements OnModuleInit, OnModuleDestroy {
  private readonly cache = new Map<string, CacheEntry>();
  private unsubscribe: Unsubscribe | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
  ) {}

  // Подписка на доменное событие (шаг 37), а не прямой вызов из UsersService:
  // сброс кэша прав — это реакция на изменение прав, а не часть операции
  // "изменить пользователя" сама по себе, и модулю users не нужно знать,
  // что PermissionsService вообще существует.
  onModuleInit(): void {
    this.unsubscribe = this.domainEvents.on('user.permissionsChanged', ({ userId }) => {
      this.invalidate(userId);
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  async getEffectivePermissions(user: User): Promise<ReadonlySet<Permission>> {
    // У суперадмина строк в user_permissions нет и быть не может
    // (см. activation.seed.ts): права не хранятся, а подразумеваются.
    // Заодно это экономит запрос к БД на каждом его действии.
    if (user.isSuperadmin) {
      return new Set(ALL_PERMISSIONS);
    }

    const cached = this.cache.get(user.id);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      return cached.permissions;
    }

    const rows = await this.prisma.userPermission.findMany({
      where: { userId: user.id },
      select: { permission: true },
    });

    // expandPermissions отбрасывает строки, которых нет в каталоге:
    // право могло быть выпилено при обновлении версии, а строка остаться.
    const permissions = expandPermissions(rows.map((row) => row.permission));
    this.cache.set(user.id, { permissions, cachedAt: Date.now() });

    return permissions;
  }

  /** Есть ли у пользователя право с учётом implies. */
  async has(user: User, permission: Permission): Promise<boolean> {
    const permissions = await this.getEffectivePermissions(user);
    return permissions.has(permission);
  }

  /**
   * Сбрасывает кэш прав пользователя.
   *
   * Вызывается при изменении набора прав: отзыв должен действовать
   * немедленно, а не через TTL. Ради этого в проекте серверные сессии,
   * а не JWT — терять это свойство на кэше нельзя.
   */
  invalidate(userId: string): void {
    this.cache.delete(userId);
  }
}
