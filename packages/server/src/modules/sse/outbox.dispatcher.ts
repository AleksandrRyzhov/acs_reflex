import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { isEventType, type EventType } from '@reflex/shared';
import { DomainEventsService, type Unsubscribe } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { SSE_OUTBOX_BATCH_SIZE, SSE_OUTBOX_POLL_INTERVAL_MS } from './sse.constants';
import { SseHub, type OutboxMessage } from './sse.hub';

/** Поля Event, из которых собираются идентификаторы затронутых сущностей сообщения. */
const ENTITY_ID_FIELDS = [
  'userId',
  'personaId',
  'deviceId',
  'departmentId',
  'accessGroupId',
  'scheduleId',
  'entityId',
] as const;

/**
 * Довозит записи из `event_outbox` до подключённых SSE-клиентов,
 * показывая каждому только то, что ему разрешено видеть (шаг 39).
 *
 * Polling 500 мс + poke() — см. docs/plan/steps/039-outbox-dispatcher.md:
 * один polling даёт задержку до полусекунды на каждое действие, один poke()
 * не гарантирует доставку (событие другого процесса или пропущенное из-за
 * гонки зависнет навсегда). Вместе — мгновенная реакция в обычном случае
 * и гарантия в исключительном.
 */
@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribePermissionsChanged: Unsubscribe | undefined;

  /** Идёт обработка пачки прямо сейчас. */
  private processing = false;
  /** poke()/тик таймера пришли, пока предыдущая пачка ещё обрабатывалась — пройти ещё раз без пропуска. */
  private pending = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: SseHub,
    private readonly domainEvents: DomainEventsService,
    @Inject(SSE_OUTBOX_POLL_INTERVAL_MS) private readonly pollIntervalMs: number,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => this.poke(), this.pollIntervalMs);

    // Права соединения закэшированы с момента подключения (шаг 38) — это
    // окно, в котором отозванные права ещё действуют для уже открытого
    // потока. Закрываем соединения этого пользователя, а не обновляем их
    // права на месте: SseController и так перечитывает права при каждом
    // новом подключении, а держать в SseHub второй, изменяемый источник
    // прав означало бы дублировать состояние, которое уже есть в
    // PermissionsService, и рисковать их рассинхроном.
    this.unsubscribePermissionsChanged = this.domainEvents.on(
      'user.permissionsChanged',
      ({ userId }) => {
        for (const connection of this.hub.connectionsOf(userId)) {
          this.hub.disconnect(connection.id);
        }
      },
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.unsubscribePermissionsChanged?.();
  }

  /** Вызывается после коммита транзакции, записавшей событие (см. withDomainEvents/AuditWriter). */
  poke(): void {
    if (this.processing) {
      this.pending = true;
      return;
    }

    this.processing = true;
    this.run()
      .catch((error) => {
        this.logger.error(
          'Рассылка event_outbox упала',
          error instanceof Error ? error.stack : String(error),
        );
      })
      .finally(() => {
        this.processing = false;
        if (this.pending) {
          this.pending = false;
          this.poke();
        }
      });
  }

  private async run(): Promise<void> {
    const entries = await this.prisma.eventOutbox.findMany({
      take: SSE_OUTBOX_BATCH_SIZE,
      orderBy: { id: 'asc' },
      include: { event: true },
    });

    if (entries.length === 0) return;

    // Рассылаем, даже если подключений сейчас нет: broadcast() на пустом
    // реестре — no-op (см. SseHub), а очередь всё равно вычищается ниже —
    // иначе она росла бы, пока никто не смотрит поток.
    for (const entry of entries) {
      if (!isEventType(entry.type)) continue;

      this.hub.broadcast({
        id: entry.id.toString(),
        type: entry.type as EventType,
        entityIds: this.extractEntityIds(entry.event),
      });
    }

    // Удаление — после рассылки, не до: при падении процесса между ними
    // лучше доставить дважды (клиент лишь повторно invalidateQueries),
    // чем не доставить вовсе.
    await this.prisma.eventOutbox.deleteMany({
      where: { id: { in: entries.map((entry) => entry.id) } },
    });
  }

  private extractEntityIds(event: Record<string, unknown>): Record<string, string> {
    const entityIds: Record<string, string> = {};
    for (const field of ENTITY_ID_FIELDS) {
      const value = event[field];
      if (typeof value === 'string') entityIds[field] = value;
    }
    return entityIds;
  }
}
