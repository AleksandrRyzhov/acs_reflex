import { Inject, Injectable, Logger } from '@nestjs/common';
import { TELEGRAM_MESSAGES, UI_MESSAGES } from '@reflex/shared';
import type { NotificationRecipient } from '../../../../generated/prisma/client';
import { isUniqueViolation } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { TelegramApiError } from '../telegram/telegram-api-error';
import type { TelegramClient } from '../telegram/telegram-client';
import type { TelegramChat, TelegramChatMemberUpdated, TelegramMessage, TelegramUpdate } from '../telegram/telegram-types';
import { NotificationRecipientsRepository } from './notification-recipients.repository';
import { hashTelegramLinkCode } from './telegram-link-code';

/** Ответов на неверный код и справку — не больше 5 на чат в час (шаг 160, п. 4). */
export const TELEGRAM_REPLY_LIMIT = 5;
const TELEGRAM_REPLY_WINDOW_MS = 60 * 60_000;
/** Сколько чатов помнит счётчик, прежде чем выбросить отжившие окна. */
const REPLY_LIMITER_PRUNE_SIZE = 1000;

/** Команда бота: `/start <код>`, в группе — `/start@<бот> <код>`. */
const COMMAND_PATTERN = /^\/([a-z]+)(?:@([A-Za-z0-9_]+))?(?:\s+(\S+))?\s*$/;

/** С каких статусов отключение в Telegram что-то меняет: у остальных чата нет или он уже отключён. */
const CONNECTED_STATUSES = ['pendingConfirm', 'active'] as const;

/** Что бот должен ответить в чат после обработки — уже после коммита. */
type Reply = { chatId: bigint; text: string } | null;

/**
 * Обновления бота (шаг 160, ADR-0032 п. 3, 8): подключение чата по коду,
 * `/stop`, `/help`, исключение из группы и блокировка, переход группы в
 * супергруппу. Всё остальное молча игнорируется. Тексты сообщений не логируются
 * (там ФИО и коды подключения).
 *
 * Обработка идемпотентна: код одноразовый, переходы статусов — условием в
 * UPDATE. После перезапуска Telegram отдаёт необработанное за сутки повторно.
 */
@Injectable()
export class TelegramUpdatesHandler {
  private readonly logger = new Logger(TelegramUpdatesHandler.name);
  /** Счётчик ответов по чатам — в памяти, на SD не пишется. */
  private readonly replies = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: NotificationRecipientsRepository,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /** Одно обновление; `botUsername` — чтобы отличить `/start@наш_бот` от команды другому боту в группе. */
  async handle(client: TelegramClient, botUsername: string | null, update: TelegramUpdate): Promise<void> {
    let reply: Reply = null;
    if (update.message) reply = await this.handleMessage(update.message, botUsername);
    else if (update.my_chat_member) await this.handleMembership(update.my_chat_member);
    if (reply) await this.send(client, reply);
  }

  private async handleMessage(message: TelegramMessage, botUsername: string | null): Promise<Reply> {
    const chatId = BigInt(message.chat.id);
    if (message.migrate_to_chat_id !== undefined) {
      await this.migrateChat(chatId, BigInt(message.migrate_to_chat_id));
      return null;
    }
    if (message.chat.type === 'channel' || !message.text) return null;
    const command = COMMAND_PATTERN.exec(message.text.trim());
    if (!command) return null;
    const [, name, addressee, argument] = command;
    // В группе команда может быть адресована другому боту.
    if (addressee && addressee.toLowerCase() !== botUsername?.toLowerCase()) return null;

    switch (name) {
      case 'start':
        return argument ? this.link(message, argument) : this.limited(chatId, TELEGRAM_MESSAGES.help);
      case 'help':
        return this.limited(chatId, TELEGRAM_MESSAGES.help);
      case 'stop':
        return this.stop(chatId);
      default:
        return null;
    }
  }

  /** `/start <код>`: верный неистёкший код → `pendingConfirm`, аудит `linked`. */
  private async link(message: TelegramMessage, code: string): Promise<Reply> {
    const chatId = BigInt(message.chat.id);
    const hash = hashTelegramLinkCode(code);
    const recipient = await this.repository.findByLinkCodeHash(this.prisma, hash);
    const now = new Date();
    if (
      !recipient ||
      recipient.status !== 'pendingLink' ||
      !recipient.linkCodeExpiresAt ||
      recipient.linkCodeExpiresAt <= now
    ) {
      return this.limited(chatId, TELEGRAM_MESSAGES.linkInvalid);
    }
    // Чат уже у другого получателя — ничего не меняется (unique chat_id держит и гонку).
    if (await this.repository.findByChatId(this.prisma, chatId)) {
      return { chatId, text: TELEGRAM_MESSAGES.alreadyLinked };
    }

    const chat = describeChat(message);
    try {
      const linked = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const changed = await this.repository.linkTelegramChat(tx, recipient.id, hash, {
          chatId,
          kind: chat.kind,
          title: chat.title,
          username: chat.username,
          linkedAt: now,
        });
        if (!changed) return { result: false };
        await this.audit.write(tx, {
          type: 'notificationRecipient.linked',
          actor: null,
          target: { notificationRecipient: { id: recipient.id, name: recipient.name } },
          params: {
            name: recipient.name,
            chat: UI_MESSAGES.notifications.telegramChatLabel(chat.title, chat.username),
          },
        });
        return { result: true };
      });
      if (!linked) return this.limited(chatId, TELEGRAM_MESSAGES.linkInvalid);
    } catch (error) {
      if (isUniqueViolation(error)) return { chatId, text: TELEGRAM_MESSAGES.alreadyLinked };
      throw error;
    }
    return { chatId, text: TELEGRAM_MESSAGES.linkRequested };
  }

  /** `/stop` от активного получателя — `left`, аудит `lost`. */
  private async stop(chatId: bigint): Promise<Reply> {
    const recipient = await this.repository.findByChatId(this.prisma, chatId);
    if (!recipient || recipient.status !== 'active') return null;
    const changed = await this.markLost(recipient, ['active'], 'left', 'stopped');
    return changed ? { chatId, text: TELEGRAM_MESSAGES.stopped } : null;
  }

  /** `my_chat_member`: пользователь заблокировал бота — `blocked`; бота исключили из группы — `left`. */
  private async handleMembership(update: TelegramChatMemberUpdated): Promise<void> {
    const status = update.new_chat_member.status;
    if (status !== 'left' && status !== 'kicked') return;
    const recipient = await this.repository.findByChatId(this.prisma, BigInt(update.chat.id));
    if (!recipient) return;
    if (update.chat.type === 'private') await this.markLost(recipient, CONNECTED_STATUSES, 'blocked', 'blocked');
    else await this.markLost(recipient, CONNECTED_STATUSES, 'left', 'left');
  }

  private async markLost(
    recipient: NotificationRecipient,
    from: readonly string[],
    status: 'left' | 'blocked',
    reason: keyof typeof UI_MESSAGES.notifications.recipientLostReasons,
  ): Promise<boolean> {
    return withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (!(await this.repository.markLost(tx, recipient.id, from, status))) return { result: false };
      await this.audit.write(tx, {
        type: 'notificationRecipient.lost',
        actor: null,
        target: { notificationRecipient: { id: recipient.id, name: recipient.name } },
        params: { name: recipient.name, reason: UI_MESSAGES.notifications.recipientLostReasons[reason] },
      });
      return { result: true };
    });
  }

  /**
   * Группа стала супергруппой — у чата новый id. Без аудита: чат тот же. Новый id
   * уже занят (повтор обновления) — ничего не меняется.
   */
  private async migrateChat(fromChatId: bigint, toChatId: bigint): Promise<void> {
    try {
      await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => ({
        result: await this.repository.migrateChat(tx, fromChatId, toChatId),
      }));
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  /** Ответ незнакомому или ошибившемуся чату — не чаще `TELEGRAM_REPLY_LIMIT` в час, дальше молчать. */
  private limited(chatId: bigint, text: string): Reply {
    const key = chatId.toString();
    const now = Date.now();
    if (this.replies.size > REPLY_LIMITER_PRUNE_SIZE) this.pruneReplies(now);
    const recent = (this.replies.get(key) ?? []).filter((at) => now - at < TELEGRAM_REPLY_WINDOW_MS);
    if (recent.length >= TELEGRAM_REPLY_LIMIT) {
      this.replies.set(key, recent);
      return null;
    }
    recent.push(now);
    this.replies.set(key, recent);
    return { chatId, text };
  }

  private pruneReplies(now: number): void {
    for (const [key, times] of this.replies) {
      if (times.every((at) => now - at >= TELEGRAM_REPLY_WINDOW_MS)) this.replies.delete(key);
    }
  }

  /** Ответ не доставлен — не повод повторять обработку: клиент уже записал в лог метод и код. */
  private async send(client: TelegramClient, reply: NonNullable<Reply>): Promise<void> {
    try {
      await client.sendMessage(reply.chatId, reply.text);
    } catch (error) {
      if (!(error instanceof TelegramApiError)) this.logger.warn(`Telegram reply failed: ${(error as Error).name}`);
    }
  }
}

/**
 * Как показать чат администратору: у личного — имя человека, у группы — её
 * название; @username — того, кто прислал код (по нему администратор узнаёт
 * человека и в группе).
 */
function describeChat(message: TelegramMessage): { kind: 'private' | 'group'; title: string | null; username: string | null } {
  const chat: TelegramChat = message.chat;
  if (chat.type === 'private') {
    const first = message.from?.first_name ?? chat.first_name;
    const last = message.from?.last_name ?? chat.last_name;
    const title = [first, last].filter(Boolean).join(' ') || null;
    return { kind: 'private', title, username: message.from?.username ?? chat.username ?? null };
  }
  return { kind: 'group', title: chat.title ?? null, username: message.from?.username ?? null };
}
