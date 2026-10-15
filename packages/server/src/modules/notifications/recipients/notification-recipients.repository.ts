import { Injectable } from '@nestjs/common';
import type { NotificationRecipient, Prisma } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/** Получатель с оператором и числом правил — для `NotificationRecipientItem`. */
export type NotificationRecipientWithUser = NotificationRecipient & {
  user: { id: string; displayName: string } | null;
  _count: { notificationRules: number; reportDeliveries: number };
};

const WITH_USER = {
  user: { select: { id: true, displayName: true } },
  // Правила событий (шаг 163) и рассылки отчётов (шаг 166) с получателем.
  _count: { select: { notificationRules: true, reportDeliveries: true } },
} as const;

/** Колонки чата Telegram, которые очищаются вместе с `chat_id`. */
const NO_TELEGRAM_CHAT = {
  chatId: null,
  telegramTitle: null,
  telegramUsername: null,
  linkedAt: null,
  confirmedAt: null,
  confirmedByUserId: null,
} as const satisfies Prisma.NotificationRecipientUpdateInput | Prisma.NotificationRecipientUncheckedUpdateInput;

export interface TelegramChatLink {
  chatId: bigint;
  kind: 'private' | 'group';
  title: string | null;
  username: string | null;
  linkedAt: Date;
}

/**
 * Получатели рассылок (шаг 160): общая таблица каналов. Методы принимают
 * `PrismaLike` первым параметром — транзакцию открывает сервис.
 */
@Injectable()
export class NotificationRecipientsRepository {
  findAll(db: PrismaLike): Promise<NotificationRecipientWithUser[]> {
    return db.notificationRecipient.findMany({ include: WITH_USER, orderBy: { name: 'asc' } });
  }

  findById(db: PrismaLike, id: string): Promise<NotificationRecipientWithUser | null> {
    return db.notificationRecipient.findUnique({ where: { id }, include: WITH_USER });
  }

  findByLinkCodeHash(db: PrismaLike, linkCodeHash: string): Promise<NotificationRecipient | null> {
    return db.notificationRecipient.findUnique({ where: { linkCodeHash } });
  }

  findByChatId(db: PrismaLike, chatId: bigint): Promise<NotificationRecipient | null> {
    return db.notificationRecipient.findUnique({ where: { chatId } });
  }

  createTelegram(
    db: PrismaLike,
    data: { name: string; kind: 'private' | 'group'; userId: string | null; linkCodeHash: string; expiresAt: Date },
  ): Promise<NotificationRecipient> {
    return db.notificationRecipient.create({
      data: {
        name: data.name,
        channel: 'telegram',
        status: 'pendingLink',
        userId: data.userId,
        telegramKind: data.kind,
        linkCodeHash: data.linkCodeHash,
        linkCodeExpiresAt: data.expiresAt,
      },
    });
  }

  update(db: PrismaLike, id: string, data: { name: string; userId: string | null }): Promise<NotificationRecipient> {
    return db.notificationRecipient.update({ where: { id }, data });
  }

  async deleteById(db: PrismaLike, id: string): Promise<void> {
    await db.notificationRecipient.delete({ where: { id } });
  }

  /** Новый код подключения: прежний чат (если был) отвязывается — CHECK требует `chat_id IS NULL` в `pendingLink`. */
  issueTelegramLink(
    db: PrismaLike,
    id: string,
    link: { linkCodeHash: string; expiresAt: Date },
  ): Promise<NotificationRecipient> {
    return db.notificationRecipient.update({
      where: { id },
      data: {
        ...NO_TELEGRAM_CHAT,
        status: 'pendingLink',
        linkCodeHash: link.linkCodeHash,
        linkCodeExpiresAt: link.expiresAt,
      },
    });
  }

  /**
   * Чат прислал верный код: `pendingLink` → `pendingConfirm`, код стирается.
   * Условие на статус и хэш — в `where`: код одноразовый, второй `/start` с тем
   * же кодом (повтор обновления после перезапуска) ничего не меняет.
   */
  async linkTelegramChat(db: PrismaLike, id: string, linkCodeHash: string, chat: TelegramChatLink): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: 'pendingLink', linkCodeHash },
      data: {
        status: 'pendingConfirm',
        linkCodeHash: null,
        linkCodeExpiresAt: null,
        chatId: chat.chatId,
        telegramKind: chat.kind,
        telegramTitle: chat.title,
        telegramUsername: chat.username,
        linkedAt: chat.linkedAt,
      },
    });
    return count === 1;
  }

  /** `pendingConfirm` → `active`; `false` — статус уже другой. */
  async confirm(db: PrismaLike, id: string, confirmedByUserId: string, at: Date): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: 'pendingConfirm' },
      data: { status: 'active', confirmedAt: at, confirmedByUserId },
    });
    return count === 1;
  }

  /** `pendingConfirm` → `unlinked`, чат забывается. */
  async reject(db: PrismaLike, id: string): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: 'pendingConfirm' },
      data: { ...NO_TELEGRAM_CHAT, status: 'unlinked' },
    });
    return count === 1;
  }

  /** Чат отключился в Telegram (`/stop`, блокировка, исключение): `left` / `blocked`; чат остаётся. */
  async markLost(
    db: PrismaLike,
    id: string,
    from: readonly string[],
    status: 'left' | 'blocked',
  ): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: { in: [...from] } },
      data: { status },
    });
    return count === 1;
  }

  /** Группа стала супергруппой: у неё новый id. */
  async migrateChat(db: PrismaLike, fromChatId: bigint, toChatId: bigint): Promise<number> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { chatId: fromChatId },
      data: { chatId: toChatId },
    });
    return count;
  }

  /**
   * Сменился бот (шаг 160, п. 5): все получатели Telegram с чатом → `unlinked`.
   * Чужой бот не может писать в чаты, которые его не запускали (ADR-0032).
   */
  async unlinkAllTelegramChats(db: PrismaLike): Promise<number> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { channel: 'telegram', chatId: { not: null } },
      data: { ...NO_TELEGRAM_CHAT, status: 'unlinked' },
    });
    return count;
  }
}
