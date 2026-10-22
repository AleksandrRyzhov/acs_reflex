import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { DomainEventsService, type Unsubscribe } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { SessionCacheService } from '../auth/session-cache.service';
import { PermissionsService } from '../permissions/permissions.service';
import { SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';
import { SseHub } from './sse.hub';

/**
 * Жизнь открытых потоков после подключения (ADR-0036):
 *
 * - один таймер на все потоки: heartbeat (ADR-0007, шаг 193) и закрытие
 *   потоков истёкших сессий (шаг 192);
 * - отзыв сессии — сразу: все отзывы проходят через
 *   `SessionCacheService.invalidateCache` (выход, «закрыть сессию», смена
 *   пароля, отключение и удаление пользователя);
 * - смена прав — без разрыва соединения: фильтр потока меняется на месте, а
 *   вкладке уходит личный кадр, и она перечитывает права и данные. Разрыв
 *   (как было до ADR-0036) обновлял фильтр, но не интерфейс: меню и кнопки
 *   оставались старыми до перезагрузки страницы.
 *
 * Отдельным провайдером, а не внутри `SseHub`: хаб — реестр без
 * зависимостей, его создают напрямую десятки тестов.
 */
@Injectable()
export class SseConnectionKeeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SseConnectionKeeper.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly unsubscribes: Unsubscribe[] = [];
  /** Номер последней смены прав оператора: из двух быстрых смен применяется только последняя. */
  private readonly permissionChanges = new Map<string, number>();

  constructor(
    private readonly hub: SseHub,
    private readonly sessions: SessionCacheService,
    private readonly permissions: PermissionsService,
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    @Inject(SSE_HEARTBEAT_INTERVAL_MS) private readonly intervalMs: number,
  ) {}

  onModuleInit(): void {
    this.unsubscribes.push(
      this.sessions.onRevoked((tokenHash) => this.hub.disconnectSession(tokenHash)),
      this.domainEvents.on('user.permissionsChanged', ({ userId }) => void this.permissionsChanged(userId)),
    );
    this.timer = setInterval(() => {
      // Сначала закрыть истёкшие — им heartbeat уже не нужен.
      this.hub.disconnectExpired(Date.now());
      this.hub.heartbeat();
    }, this.intervalMs);
    // Таймер не должен держать процесс (и поток bun test) живым.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
  }

  /**
   * Сразу, синхронно — потокам оператора не уходит ничего, пока новые права
   * не прочитаны: ни одного кадра по отозванному праву. Затем — новые права
   * на место и личный кадр. Не прочитали (БД не ответила, оператора нет) —
   * потоки закрываются: переподключатся и прочитают права сами.
   */
  private async permissionsChanged(userId: string): Promise<void> {
    this.hub.suspendUser(userId);
    const change = (this.permissionChanges.get(userId) ?? 0) + 1;
    this.permissionChanges.set(userId, change);
    // Кэш прав сбрасывает и сам PermissionsService на это событие, но порядок
    // подписчиков не гарантирован — без сброса здесь можно прочитать старое.
    this.permissions.invalidate(userId);

    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (this.permissionChanges.get(userId) !== change) return;
      if (!user) {
        this.hub.disconnectUser(userId);
        return;
      }
      const permissions = await this.permissions.getEffectivePermissions(user);
      if (this.permissionChanges.get(userId) !== change) return;
      this.hub.applyPermissions(userId, permissions);
    } catch (error) {
      this.logger.error('Права оператора для потока SSE не прочитаны', error instanceof Error ? error.stack : String(error));
      if (this.permissionChanges.get(userId) === change) this.hub.disconnectUser(userId);
    } finally {
      if (this.permissionChanges.get(userId) === change) this.permissionChanges.delete(userId);
    }
  }
}
