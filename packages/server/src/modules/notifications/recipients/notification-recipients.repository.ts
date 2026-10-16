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

  /** Получатель-почта с этим адресом, регистр не важен (шаг 170). */
  findByEmail(db: PrismaLike, email: string): Promise<NotificationRecipient | null> {
    return db.notificationRecipient.findFirst({
      where: { channel: 'email', email: { equals: email, mode: 'insensitive' } },
    });
  }

  /** Новый получатель-адрес: сразу `pendingCode` с хэшем кода из письма. Id — от сервиса: от него хэш. */
  createEmail(
    db: PrismaLike,
    data: { id: string; name: string; email: string; userId: string | null; codeHash: string; expiresAt: Date },
  ): Promise<NotificationRecipient> {
    return db.notificationRecipient.create({
      data: {
        id: data.id,
        name: data.name,
        channel: 'email',
        status: 'pendingCode',
        userId: data.userId,
        email: data.email,
        emailCodeHash: data.codeHash,
        emailCodeExpiresAt: data.expiresAt,
      },
    });
  }

  /**
   * Новый код (прежний недействителен): из `pendingCode` или `blocked`
   * (адрес мог временно не приниматься); попытки — заново. `false` — статус другой.
   */
  async issueEmailCode(db: PrismaLike, id: string, code: { codeHash: string; expiresAt: Date }): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, channel: 'email', status: { in: ['pendingCode', 'blocked'] } },
      data: {
        status: 'pendingCode',
        emailCodeHash: code.codeHash,
        emailCodeExpiresAt: code.expiresAt,
        emailCodeAttempts: 0,
        confirmedAt: null,
        confirmedByUserId: null,
      },
    });
    return count === 1;
  }

  /** Новый адрес: снова `pendingCode` с новым кодом, прежнее подтверждение снимается. */
  changeEmail(
    db: PrismaLike,
    id: string,
    data: { email: string; codeHash: string; expiresAt: Date },
  ): Promise<NotificationRecipient> {
    return db.notificationRecipient.update({
      where: { id },
      data: {
        email: data.email,
        status: 'pendingCode',
        emailCodeHash: data.codeHash,
        emailCodeExpiresAt: data.expiresAt,
        emailCodeAttempts: 0,
        confirmedAt: null,
        confirmedByUserId: null,
      },
    });
  }

  /**
   * Неверный код: попытка +1 — только у того же кода и пока попытки есть.
   * Возвращает число попыток после записи; `null` — код уже другой или
   * получатель не ждёт кода.
   */
  async registerEmailCodeFailure(db: PrismaLike, id: string, codeHash: string, maxAttempts: number): Promise<number | null> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: 'pendingCode', emailCodeHash: codeHash, emailCodeAttempts: { lt: maxAttempts } },
      data: { emailCodeAttempts: { increment: 1 } },
    });
    if (count !== 1) return null;
    const row = await db.notificationRecipient.findUnique({ where: { id }, select: { emailCodeAttempts: true } });
    return row?.emailCodeAttempts ?? null;
  }

  /** Верный код: `pendingCode` → `active`, код стирается. Условие на хэш — в `where`: код одноразовый. */
  async confirmEmail(db: PrismaLike, id: string, codeHash: string, confirmedByUserId: string, at: Date): Promise<boolean> {
    const { count } = await db.notificationRecipient.updateMany({
      where: { id, status: 'pendingCode', emailCodeHash: codeHash },
      data: {
        status: 'active',
        emailCodeHash: null,
        emailCodeExpiresAt: null,
        emailCodeAttempts: 0,
        confirmedAt: at,
        confirmedByUserId,
      },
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
