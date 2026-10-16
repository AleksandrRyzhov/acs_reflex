import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  AppException,
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_TTL_MINUTES,
  formatErrorMessage,
  NOTIFICATION_MESSAGES,
  UI_MESSAGES,
  type NotificationText,
  type ChangeRecipientEmailDto,
  type CreateEmailRecipientDto,
  type CreateTelegramRecipientDto,
  type NotificationChannel,
  type NotificationRecipientItem,
  type NotificationRecipientStatus,
  type SaveNotificationRecipientDto,
  type TelegramChatKind,
  type TelegramRecipientLinkResponse,
} from '@reflex/shared';
import type { NotificationRecipient, User } from '../../../../generated/prisma/client';
import { isForeignKeyViolation, isUniqueViolation, violatedConstraint } from '../../../common/database/prisma-errors';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import type { TransactionClient } from '../../../database/transaction.types';
import { AuditWriter } from '../../audit/audit.writer';
import { NotificationOutbox } from '../delivery/notification-outbox';
import { MailSettingsService } from '../mail/mail-settings.service';
import { TelegramBotService } from '../telegram/telegram-bot.service';
import {
  NotificationRecipientsRepository,
  type NotificationRecipientWithUser,
} from './notification-recipients.repository';
import { botReply } from './bot-reply';
import { EMAIL_CODE_TTL_MS, EmailCodeThrottle, emailCodeMatches, generateEmailCode, hashEmailCode } from './email-code';
import {
  generateTelegramLinkCode,
  hashTelegramLinkCode,
  TELEGRAM_LINK_TTL_MS,
  telegramLinkUrl,
} from './telegram-link-code';

/** Частичный unique `lower(email)` (шаг 170). */
const EMAIL_CONSTRAINT = 'notification_recipients_email_key';

/**
 * Получатели рассылок (шаг 160, ADR-0032 п. 3, ADR-0034 п. 1): общие операции —
 * для любого канала, создание и подключение — свои у канала.
 * Чат Telegram приходит из опроса бота (`TelegramUpdatesHandler`), подтверждает
 * его администратор — без подтверждения ничего не отправляется. Адрес почты
 * (шаг 170) подтверждается кодом из письма: получатель называет его администратору.
 */
@Injectable()
export class NotificationRecipientsService {
  /** Письма с кодом: не чаще раза в минуту и 10 в сутки на получателя (в памяти). */
  private readonly codeThrottle = new EmailCodeThrottle();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: NotificationRecipientsRepository,
    private readonly bot: TelegramBotService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly delivery: NotificationOutbox,
    private readonly mail: MailSettingsService,
  ) {}

  async list(): Promise<NotificationRecipientItem[]> {
    return (await this.repository.findAll(this.prisma)).map(toRecipientItem);
  }

  async createTelegram(dto: CreateTelegramRecipientDto, actor: User): Promise<TelegramRecipientLinkResponse> {
    const botUsername = await this.requireBotUsername();
    const userId = await this.checkUser(dto.userId);
    const code = generateTelegramLinkCode();
    const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MS);

    const created = await this.wrapConstraints(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const recipient = await this.repository.createTelegram(tx, {
          name: dto.name,
          kind: dto.kind,
          userId,
          linkCodeHash: hashTelegramLinkCode(code),
          expiresAt,
        });
        await this.audit.write(tx, {
          type: 'notificationRecipient.created',
          actor,
          target: { notificationRecipient: { id: recipient.id, name: recipient.name } },
          params: { name: recipient.name },
        });
        return { result: recipient };
      }),
    );

    return {
      recipient: await this.item(created.id),
      link: { url: telegramLinkUrl(botUsername, dto.kind, code), expiresAt: expiresAt.toISOString() },
    };
  }

  async update(id: string, dto: SaveNotificationRecipientDto, actor: User): Promise<NotificationRecipientItem> {
    const existing = await this.find(id);
    const userId = dto.userId ?? null;
    if (existing.name === dto.name && existing.userId === userId) return toRecipientItem(existing);
    await this.checkUser(userId);

    await this.wrapConstraints(dto.name, () =>
      withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
        const updated = await this.repository.update(tx, id, { name: dto.name, userId });
        await this.audit.write(tx, {
          type: 'notificationRecipient.updated',
          actor,
          target: { notificationRecipient: { id, name: updated.name } },
          params: { name: updated.name },
        });
        return { result: updated };
      }),
    );
    return this.item(id);
  }

  async remove(id: string, actor: User): Promise<void> {
    const existing = await this.find(id);
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // entityId — без внешнего ключа, порядок записи не важен; пишется до удаления, как у должностей.
      await this.audit.write(tx, {
        type: 'notificationRecipient.deleted',
        actor,
        target: { notificationRecipient: { id, name: existing.name } },
        params: { name: existing.name },
      });
      await this.repository.deleteById(tx, id);
      return { result: undefined };
    });
  }

  /** Новый код подключения; у получателя с чатом чат сначала отвязывается. */
  async issueTelegramLink(id: string, actor: User): Promise<TelegramRecipientLinkResponse> {
    const existing = await this.find(id);
    this.requireTelegram(existing);
    const botUsername = await this.requireBotUsername();
    const code = generateTelegramLinkCode();
    const expiresAt = new Date(Date.now() + TELEGRAM_LINK_TTL_MS);
    const kind = existing.telegramKind as TelegramChatKind;

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.repository.issueTelegramLink(tx, id, { linkCodeHash: hashTelegramLinkCode(code), expiresAt });
      await this.audit.write(tx, {
        type: existing.chatId === null ? 'notificationRecipient.linkIssued' : 'notificationRecipient.unlinked',
        actor,
        target: { notificationRecipient: { id, name: existing.name } },
        params: { name: existing.name },
      });
      return { result: undefined };
    });

    return {
      recipient: await this.item(id),
      link: { url: telegramLinkUrl(botUsername, kind, code), expiresAt: expiresAt.toISOString() },
    };
  }

  async confirmTelegram(id: string, actor: User): Promise<NotificationRecipientItem> {
    const existing = await this.find(id);
    this.requireTelegram(existing);
    await this.inTelegramState(existing, (tx) => this.repository.confirm(tx, id, actor.id, new Date()), {
      type: 'notificationRecipient.confirmed',
      actor,
    });
    this.reply(existing, NOTIFICATION_MESSAGES.bot.confirmed);
    return this.item(id);
  }

  async rejectTelegram(id: string, actor: User): Promise<NotificationRecipientItem> {
    const existing = await this.find(id);
    this.requireTelegram(existing);
    await this.inTelegramState(existing, (tx) => this.repository.reject(tx, id), {
      type: 'notificationRecipient.rejected',
      actor,
    });
    // Чат уже забыт в БД — ответ уходит по id, прочитанному до отклонения.
    this.reply(existing, NOTIFICATION_MESSAGES.bot.rejected);
    return this.item(id);
  }

  /** Переход из `pendingConfirm`: условие — в UPDATE, иначе `wrongState` (гонка двух операторов тоже). */
  private async inTelegramState(
    existing: NotificationRecipient,
    change: (tx: TransactionClient) => Promise<boolean>,
    audit: { type: 'notificationRecipient.confirmed' | 'notificationRecipient.rejected'; actor: User },
  ): Promise<void> {
    const wrongState = (): AppException =>
      new AppException('notificationRecipient.wrongState', { name: existing.name, recipientId: existing.id });
    if (existing.status !== 'pendingConfirm') throw wrongState();
    const chat = UI_MESSAGES.notifications.telegramChatLabel(existing.telegramTitle, existing.telegramUsername);
    const changed = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (!(await change(tx))) return { result: false };
      await this.audit.write(tx, {
        type: audit.type,
        actor: audit.actor,
        target: { notificationRecipient: { id: existing.id, name: existing.name } },
        params: {
          name: existing.name,
          // `confirmed` общий с почтой (шаг 170): «подключение чата Telegram … подтверждено».
          chat: audit.type === 'notificationRecipient.confirmed' ? UI_MESSAGES.notifications.confirmedTarget.telegram(chat) : chat,
        },
      });
      return { result: true };
    });
    if (!changed) throw wrongState();
  }

  // --- Почта (шаг 170, ADR-0034 п. 5) ---

  /** Новый адрес: сразу `pendingCode` и письмо с кодом. Почта не настроена — `mail.notConfigured`. */
  async createEmail(dto: CreateEmailRecipientDto, actor: User): Promise<NotificationRecipientItem> {
    this.requireMail();
    const userId = await this.checkUser(dto.userId);
    await this.checkEmailFree(dto.email, null);
    const id = randomUUID();
    const code = generateEmailCode();
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);

    await this.wrapConstraints(
      dto.name,
      () =>
        withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
          const recipient = await this.repository.createEmail(tx, {
            id,
            name: dto.name,
            email: dto.email,
            userId,
            codeHash: hashEmailCode(id, code),
            expiresAt,
          });
          const target = { notificationRecipient: { id, name: recipient.name } };
          await this.audit.write(tx, { type: 'notificationRecipient.created', actor, target, params: { name: recipient.name } });
          await this.audit.write(tx, {
            type: 'notificationRecipient.codeSent',
            actor,
            target,
            params: { name: recipient.name, email: dto.email },
          });
          return { result: undefined };
        }),
      dto.email,
    );

    this.codeThrottle.record(id);
    this.sendCode({ id, name: dto.name, email: dto.email }, code);
    return this.item(id);
  }

  /** Новый код: прежний недействителен, попытки — заново. Не чаще раза в минуту и 10 в сутки. */
  async issueEmailCode(id: string, actor: User): Promise<void> {
    const existing = await this.find(id);
    const email = this.requireEmail(existing);
    if (existing.status !== 'pendingCode' && existing.status !== 'blocked') throw this.wrongState(existing);
    this.requireMail();
    this.codeThrottle.check(id, { minute: true });
    const code = generateEmailCode();
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);

    const issued = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (!(await this.repository.issueEmailCode(tx, id, { codeHash: hashEmailCode(id, code), expiresAt }))) {
        return { result: false };
      }
      await this.audit.write(tx, {
        type: 'notificationRecipient.codeSent',
        actor,
        target: { notificationRecipient: { id, name: existing.name } },
        params: { name: existing.name, email },
      });
      return { result: true };
    });
    if (!issued) throw this.wrongState(existing);

    this.codeThrottle.record(id);
    this.sendCode({ id, name: existing.name, email }, code);
  }

  /**
   * Код из письма: верный — `active`; неверный — попытка +1 (`codeInvalid` с
   * остатком); срок вышел или попытки кончились — `codeExpired`.
   */
  async verifyEmail(id: string, code: string, actor: User): Promise<NotificationRecipientItem> {
    const existing = await this.find(id);
    const email = this.requireEmail(existing);
    const storedHash = existing.emailCodeHash;
    if (existing.status !== 'pendingCode' || storedHash === null) throw this.wrongState(existing);
    const expired =
      existing.emailCodeAttempts >= EMAIL_CODE_MAX_ATTEMPTS ||
      existing.emailCodeExpiresAt === null ||
      existing.emailCodeExpiresAt.getTime() <= Date.now();
    if (expired) throw codeExpired();

    if (!emailCodeMatches(id, code, storedHash)) {
      // Попытка пишется без аудита: её итог — ошибка запроса, а не операция.
      const attempts = await this.repository.registerEmailCodeFailure(this.prisma, id, storedHash, EMAIL_CODE_MAX_ATTEMPTS);
      const left = attempts === null ? 0 : EMAIL_CODE_MAX_ATTEMPTS - attempts;
      if (left <= 0) throw codeExpired();
      throw new AppException('notificationRecipient.codeInvalid', { left }, {
        fieldErrors: { code: formatErrorMessage('notificationRecipient.codeInvalid', { left }) },
      });
    }

    const confirmed = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      if (!(await this.repository.confirmEmail(tx, id, storedHash, actor.id, new Date()))) return { result: false };
      await this.audit.write(tx, {
        type: 'notificationRecipient.confirmed',
        actor,
        target: { notificationRecipient: { id, name: existing.name } },
        params: { name: existing.name, chat: UI_MESSAGES.notifications.confirmedTarget.email(email) },
      });
      return { result: true };
    });
    // Код успели заменить или исчерпать параллельно.
    if (!confirmed) throw codeExpired();
    return this.item(id);
  }

  /**
   * Новый адрес — снова `pendingCode` и письмо с кодом; прежнее подтверждение
   * снимается. Тот же адрес (регистр не важен) — ничего не меняется: новый код
   * отправляет `email-code`.
   */
  async changeEmail(id: string, dto: ChangeRecipientEmailDto, actor: User): Promise<NotificationRecipientItem> {
    const existing = await this.find(id);
    const previous = this.requireEmail(existing);
    if (previous.toLowerCase() === dto.email.toLowerCase()) return toRecipientItem(existing);
    this.requireMail();
    await this.checkEmailFree(dto.email, id);
    // Исправить опечатку сразу после создания — не повтор: только суточный лимит.
    this.codeThrottle.check(id, { minute: false });
    const code = generateEmailCode();
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);

    await this.wrapConstraints(
      existing.name,
      () =>
        withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
          await this.repository.changeEmail(tx, id, { email: dto.email, codeHash: hashEmailCode(id, code), expiresAt });
          await this.audit.write(tx, {
            type: 'notificationRecipient.emailChanged',
            actor,
            target: { notificationRecipient: { id, name: existing.name } },
            params: { name: existing.name, email: dto.email },
          });
          return { result: undefined };
        }),
      dto.email,
    );

    this.codeThrottle.record(id);
    this.sendCode({ id, name: existing.name, email: dto.email }, code);
    return this.item(id);
  }

  /**
   * Письмо с кодом — системное (шаг 170, п. 2): прямо на адрес, в обход
   * «только активным», приоритетом `alarm` — не ждёт за отчётами. Код — только
   * в письме: в журнале отправки — заголовок без кода.
   */
  private sendCode(recipient: { id: string; name: string; email: string }, code: string): void {
    const M = NOTIFICATION_MESSAGES.mail.code;
    const now = new Date();
    this.delivery.enqueue({
      directEmail: { address: recipient.email, name: recipient.name, recipientId: recipient.id },
      content: {
        icon: '',
        title: M.title,
        lines: [M.intro, M.expires(EMAIL_CODE_TTL_MINUTES), M.ignore],
        at: now.toISOString(),
        late: false,
        priority: 'alarm',
        trigger: null,
      },
      mail: { kind: 'code', code },
      source: { kind: 'system', label: NOTIFICATION_MESSAGES.sources.system },
      createdAt: now,
    });
  }

  private requireMail(): void {
    if (!this.mail.activeSender()) throw new AppException('mail.notConfigured');
  }

  private requireEmail(recipient: NotificationRecipient): string {
    if (recipient.channel !== 'email' || recipient.email === null) {
      throw new AppException('notificationRecipient.wrongChannel', { name: recipient.name, recipientId: recipient.id });
    }
    return recipient.email;
  }

  private wrongState(recipient: NotificationRecipient): AppException {
    return new AppException('notificationRecipient.wrongState', { name: recipient.name, recipientId: recipient.id });
  }

  /** Адрес уже у другого получателя — 409 с его именем и id (регистр не важен). */
  private async checkEmailFree(email: string, selfId: string | null): Promise<void> {
    const owner = await this.repository.findByEmail(this.prisma, email);
    if (owner && owner.id !== selfId) throw emailTaken(email, owner);
  }

  /**
   * `POST /notification-recipients/:id/test` (шаг 162): «Проверка связи» через
   * очередь. Получатель не активен — очередь выбросит сообщение с записью в
   * журнале отправки.
   */
  async sendTest(id: string): Promise<void> {
    const recipient = await this.find(id);
    const now = new Date();
    this.delivery.enqueue({
      recipientId: recipient.id,
      content: {
        icon: '🔔',
        title: NOTIFICATION_MESSAGES.test.title,
        lines: [],
        at: now.toISOString(),
        late: false,
        priority: 'normal',
        trigger: null,
      },
      source: { kind: 'test', label: NOTIFICATION_MESSAGES.sources.test },
      createdAt: now,
    });
  }

  /**
   * Сообщение в чат после коммита — через очередь доставки (шаг 162), прямо в
   * чат: после отклонения чат уже не получатель. Ошибка отправки операцию не
   * откатывает — она в журнале отправки.
   */
  private reply(recipient: NotificationRecipient, text: NotificationText): void {
    if (recipient.chatId === null) return;
    this.delivery.enqueue(
      botReply({ chatId: recipient.chatId, name: recipient.name, recipientId: recipient.id }, text),
    );
  }

  private async item(id: string): Promise<NotificationRecipientItem> {
    return toRecipientItem(await this.find(id));
  }

  private async find(id: string): Promise<NotificationRecipientWithUser> {
    const recipient = await this.repository.findById(this.prisma, id);
    if (!recipient) throw new AppException('notificationRecipient.notFound');
    return recipient;
  }

  private requireTelegram(recipient: NotificationRecipient): void {
    if (recipient.channel !== 'telegram') {
      throw new AppException('notificationRecipient.wrongChannel', { name: recipient.name, recipientId: recipient.id });
    }
  }

  /** Ссылка строится по имени бота из `getMe`: нет имени — бот не настроен. */
  private async requireBotUsername(): Promise<string> {
    const bot = await this.bot.findBot();
    if (!bot?.botUsername) throw new AppException('telegram.botNotConfigured');
    return bot.botUsername;
  }

  private async checkUser(userId: string | null | undefined): Promise<string | null> {
    if (userId == null) return null;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw userNotFound();
    return userId;
  }

  /** Имя занято или оператор удалён между проверкой и коммитом — ловится вокруг всей транзакции. */
  private async wrapConstraints<T>(name: string, operation: () => Promise<T>, email?: string): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (email !== undefined && isUniqueViolation(error) && violatedConstraint(error) === EMAIL_CONSTRAINT) {
        throw emailTaken(email, await this.repository.findByEmail(this.prisma, email), error);
      }
      if (isUniqueViolation(error)) {
        throw new AppException(
          'notificationRecipient.nameTaken',
          { name },
          { fieldErrors: { name: formatErrorMessage('notificationRecipient.nameTaken', { name }) }, cause: error },
        );
      }
      if (isForeignKeyViolation(error)) throw userNotFound();
      throw error;
    }
  }
}

function emailTaken(email: string, owner: NotificationRecipient | null, cause?: unknown): AppException {
  const params = { email, name: owner?.name ?? '', recipientId: owner?.id ?? '' };
  return new AppException('notificationRecipient.emailTaken', params, {
    fieldErrors: { email: formatErrorMessage('notificationRecipient.emailTaken', params) },
    ...(cause !== undefined ? { cause } : {}),
  });
}

function codeExpired(): AppException {
  return new AppException('notificationRecipient.codeExpired', undefined, {
    fieldErrors: { code: formatErrorMessage('notificationRecipient.codeExpired') },
  });
}

function userNotFound(): AppException {
  return new AppException('notificationRecipient.userNotFound', undefined, {
    fieldErrors: { userId: formatErrorMessage('notificationRecipient.userNotFound') },
  });
}

/** Ни кода, ни его хэша, ни id чата (шаг 160, п. 3); адрес почты — виден (шаг 170). */
export function toRecipientItem(recipient: NotificationRecipientWithUser): NotificationRecipientItem {
  const status = recipient.status as NotificationRecipientStatus;
  return {
    id: recipient.id,
    name: recipient.name,
    channel: recipient.channel as NotificationChannel,
    status,
    telegramKind: recipient.telegramKind as TelegramChatKind | null,
    telegramTitle: recipient.telegramTitle,
    telegramUsername: recipient.telegramUsername,
    linkedAt: recipient.linkedAt?.toISOString() ?? null,
    confirmedAt: recipient.confirmedAt?.toISOString() ?? null,
    codeExpiresAt:
      status === 'pendingLink'
        ? (recipient.linkCodeExpiresAt?.toISOString() ?? null)
        : status === 'pendingCode'
          ? (recipient.emailCodeExpiresAt?.toISOString() ?? null)
          : null,
    email: recipient.email,
    codeAttemptsLeft: status === 'pendingCode' ? Math.max(0, EMAIL_CODE_MAX_ATTEMPTS - recipient.emailCodeAttempts) : null,
    userId: recipient.user?.id ?? null,
    userName: recipient.user?.displayName ?? null,
    ruleCount: recipient._count.notificationRules,
    deliveryCount: recipient._count.reportDeliveries,
    createdAt: recipient.createdAt.toISOString(),
    updatedAt: recipient.updatedAt.toISOString(),
  };
}
