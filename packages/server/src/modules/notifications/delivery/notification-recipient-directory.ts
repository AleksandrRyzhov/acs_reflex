import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  UI_MESSAGES,
  type DeliveryChannel,
  type NotificationRecipientStatus,
  type TelegramChatKind,
} from '@reflex/shared';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import type { ActiveRecipient, RecipientDirectory, RecipientSnapshot } from './delivery-types';

/**
 * Получатели для очереди доставки (шаг 162): кэш всех получателей в памяти,
 * одним запросом; сбрасывается по `audit.committed` с типами
 * `notificationRecipient.*` — любое изменение получателя пишет аудит. Таблица
 * маленькая (десятки строк), поэтому читается целиком, а не по одному.
 */
@Injectable()
export class NotificationRecipientDirectory implements RecipientDirectory, OnModuleDestroy {
  private cache: Promise<Map<string, RecipientSnapshot>> | null = null;
  private readonly unsubscribe: Unsubscribe;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: NotificationRecipientsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {
    this.unsubscribe = domainEvents.on('audit.committed', ({ entries }) => {
      if (entries.some((entry) => entry.type.startsWith('notificationRecipient.'))) this.cache = null;
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe();
  }

  async find(id: string): Promise<RecipientSnapshot | null> {
    return (await this.load()).get(id) ?? null;
  }

  forget(): void {
    this.cache = null;
  }

  /**
   * Канал сообщил, что получателя больше нет (бот заблокирован, исключён из
   * группы): `active` → `blocked` / `left` и аудит `notificationRecipient.lost`.
   * Уже не `active` (опрос бота успел раньше) — ничего не меняется.
   */
  async markGone(recipient: ActiveRecipient & { id: string }, status: 'blocked' | 'left'): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (!(await this.repository.markLost(tx, recipient.id, ['active'], status))) return { result: undefined };
      await this.audit.write(tx, {
        type: 'notificationRecipient.lost',
        actor: null,
        target: { notificationRecipient: { id: recipient.id, name: recipient.name } },
        params: {
          name: recipient.name,
          reason: lostReason(recipient.channel, status),
        },
      });
      return { result: undefined };
    });
    this.cache = null;
  }

  private load(): Promise<Map<string, RecipientSnapshot>> {
    if (!this.cache) {
      const loading = this.repository.findAll(this.prisma).then(
        (rows) =>
          new Map(
            rows.map((row) => [
              row.id,
              {
                id: row.id,
                name: row.name,
                channel: row.channel as DeliveryChannel,
                status: row.status as NotificationRecipientStatus,
                telegramChatId: row.chatId,
                telegramKind: row.telegramKind as TelegramChatKind | null,
                email: row.email,
              },
            ]),
          ),
      );
      // Неудачная загрузка (нет БД) не запоминается — следующий вызов попробует снова.
      loading.catch(() => {
        if (this.cache === loading) this.cache = null;
      });
      this.cache = loading;
    }
    return this.cache;
  }
}

/** Причина в журнале: почта — «адреса нет», Telegram — заблокирован или исключён. */
function lostReason(channel: DeliveryChannel, status: 'blocked' | 'left'): string {
  const reasons = UI_MESSAGES.notifications.recipientLostReasons;
  if (channel === 'email') return reasons.emailGone;
  return status === 'blocked' ? reasons.blocked : reasons.left;
}
