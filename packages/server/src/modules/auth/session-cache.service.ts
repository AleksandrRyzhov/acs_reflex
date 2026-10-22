import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DomainEventsService, type Unsubscribe } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import type { Session } from '../../../generated/prisma/client';

/**
 * Кэш живёт 5 минут: по его истечении сессия перечитывается из БД. Отзыв
 * (выход, отключение, удаление, смена пароля) сбрасывает запись сразу.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  session: Session;
  cachedAt: number;
}

/**
 * Кэш сессий в памяти процесса.
 *
 * На каждый запрос ходить в БД накладно (SD-карта, латентность), а
 * сессия почти всегда не меняется между запросами одного оператора.
 * Кэшируется только сама сессия, не пользователь: права должны
 * перечитываться отдельно, если понадобится их актуальность.
 */
@Injectable()
export class SessionCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly revokedListeners = new Set<(tokenHash: string) => void>();
  private unsubscribeDeactivated: Unsubscribe | undefined;
  private unsubscribeDeleted: Unsubscribe | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
  ) {}

  // Деактивация и удаление пользователя закрывают его сессии в БД внутри
  // той же транзакции (см. UsersService); сброс этого in-memory кэша —
  // побочный эффект после коммита, поэтому он подписчик на доменное
  // событие (шаг 37), а не вызов, зашитый в UsersService.
  onModuleInit(): void {
    const invalidateAll = ({ sessionTokenHashes }: { sessionTokenHashes: readonly string[] }): void => {
      sessionTokenHashes.forEach((tokenHash) => this.invalidateCache(tokenHash));
    };

    this.unsubscribeDeactivated = this.domainEvents.on('user.deactivated', invalidateAll);
    this.unsubscribeDeleted = this.domainEvents.on('user.deleted', invalidateAll);
  }

  onModuleDestroy(): void {
    this.unsubscribeDeactivated?.();
    this.unsubscribeDeleted?.();
  }

  async getSession(tokenHash: string): Promise<Session | null> {
    const cached = this.cache.get(tokenHash);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      return cached.session;
    }

    const session = await this.prisma.session.findUnique({ where: { tokenHash } });
    if (session) {
      this.cache.set(tokenHash, { session, cachedAt: Date.now() });
    } else {
      this.cache.delete(tokenHash);
    }

    return session;
  }

  /**
   * Обновляет закэшированную сессию (SessionGuard записал новое lastSeenAt).
   * Время кэширования не продлевается: запись по-прежнему перечитается из
   * БД по истечении TTL.
   */
  remember(tokenHash: string, session: Session): void {
    const cached = this.cache.get(tokenHash);
    this.cache.set(tokenHash, { session, cachedAt: cached?.cachedAt ?? Date.now() });
  }

  /**
   * Сбрасывает кэш одной сессии — нужно при logout, чтобы отозванный токен не жил ещё 5 минут.
   *
   * Через этот метод проходит любой отзыв (выход, «закрыть сессию», смена
   * пароля, отключение и удаление пользователя), поэтому здесь же
   * оповещаются подписчики: открытый поток SSE этой сессии должен закрыться
   * сразу, а не жить до переподключения (шаг 192, ADR-0036).
   */
  invalidateCache(tokenHash: string): void {
    this.cache.delete(tokenHash);
    for (const listener of this.revokedListeners) {
      try {
        listener(tokenHash);
      } catch {
        // Сбой подписчика не должен ни сорвать отзыв, ни лишить оповещения остальных.
      }
    }
  }

  /** Подписка на отзыв сессии (шаг 192). Возвращает отписку. */
  onRevoked(listener: (tokenHash: string) => void): Unsubscribe {
    this.revokedListeners.add(listener);
    return () => {
      this.revokedListeners.delete(listener);
    };
  }

  /** CSRF-токен той же сессии — переиспользует кэш, отдельного похода в БД не требуется. */
  async getCsrfToken(tokenHash: string): Promise<string | null> {
    const session = await this.getSession(tokenHash);
    return session?.csrfToken ?? null;
  }
}
