import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  DEFAULT_MAIL_FROM_NAME,
  DEFAULT_MAIL_MAX_PER_HOUR,
  formatErrorMessage,
  NOTIFICATION_MESSAGES,
  UI_MESSAGES,
  type MailSecurity,
  type MailSettingsView,
  type SaveMailSettingsDto,
  type SendTestMailDto,
} from '@reflex/shared';
import type { MailSettings, User } from '../../../../generated/prisma/client';
import { MasterKeyCipher, type EncryptedSecret } from '../../../common/crypto/master-key-cipher';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { NOTIFICATION_TIME_ZONE } from '../router/router-settings';
import { classifySmtpError, isCertificateError, isSmtpAuthError, smtpErrorCode } from './classify-smtp-error';
import { isSmtpError, MailSender, type MailSenderConfig } from './mail-sender';
import { MailSettingsRepository, storedMailPassword } from './mail-settings.repository';
import { MailState } from './mail-state';
import { isPrivateMailHost } from './private-host';

/** DI-токен шифра пароля почты: MasterKeyCipher с назначением `mail` (ADR-0034, п. 4). */
export const MAIL_SECRET_CIPHER = Symbol('MAIL_SECRET_CIPHER');

/** AAD пароля: шифртекст принадлежит строке настроек почты. */
const MAIL_AAD = 'mail-settings';

/** Проверочных писем — не больше стольких за час (шаг 169, п. 4). */
export const MAIL_TEST_LIMIT = 5;
const MAIL_TEST_WINDOW_MS = 60 * 60_000;

/** Значения формы, пока настроек нет. */
const DEFAULTS = { port: 587, security: 'starttls' as MailSecurity };

/**
 * Настройки почты (шаг 169, ADR-0034) — по образцу TelegramBotService: пароль
 * хранится зашифрованным и не покидает сервер; новые параметры проверяются входом
 * на SMTP до транзакции (сеть — вне её). Отправитель с пулом соединений
 * пересоздаётся после каждого сохранения.
 */
@Injectable()
export class MailSettingsService implements OnModuleInit, OnModuleDestroy {
  private sender: MailSender | null = null;
  /** Параметры текущего отправителя — пересоздавать ли его и что назвать в ошибке. */
  private senderConfigOf: MailSenderConfig | null = null;
  /** Писем в час (настройка): общий лимит транспорта почты (шаг 170). */
  private maxPerHour: number = DEFAULT_MAIL_MAX_PER_HOUR;
  /** Время проверочных писем за последний час — только память: после перезапуска счёт заново. */
  private testSentAt: number[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: MailSettingsRepository,
    private readonly state: MailState,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(MAIL_SECRET_CIPHER) private readonly cipher: MasterKeyCipher,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  async onModuleInit(): Promise<void> {
    this.apply(await this.repository.find(this.prisma));
  }

  onModuleDestroy(): void {
    this.sender?.close();
    this.sender = null;
  }

  async view(): Promise<MailSettingsView> {
    const row = await this.repository.find(this.prisma);
    this.state.setConfig(this.configState(row));
    const calls = this.state.calls();
    return {
      configured: row !== null,
      enabled: row?.enabled ?? false,
      host: row?.host ?? null,
      port: row?.port ?? DEFAULTS.port,
      security: (row?.security as MailSecurity | undefined) ?? DEFAULTS.security,
      allowSelfSigned: row?.allowSelfSigned ?? false,
      username: row?.username ?? null,
      passwordSet: row?.passwordCipher != null,
      fromAddress: row?.fromAddress ?? null,
      fromName: row?.fromName ?? DEFAULT_MAIL_FROM_NAME,
      maxPerHour: row?.maxPerHour ?? DEFAULT_MAIL_MAX_PER_HOUR,
      status: this.state.status(),
      lastErrorCode: calls.lastErrorCode,
      lastOkAt: calls.lastOkAt?.toISOString() ?? null,
    };
  }

  async save(dto: SaveMailSettingsDto, actor: User): Promise<MailSettingsView> {
    const current = await this.repository.find(this.prisma);

    // Без шифрования — только сервер в сети организации: пароль не уходит открытым текстом.
    if (dto.security === 'none' && !(await isPrivateMailHost(dto.host))) {
      throw new AppException('mail.insecureNotAllowed', undefined, {
        fieldErrors: { security: formatErrorMessage('mail.insecureNotAllowed') },
      });
    }

    const password = this.passwordFor(dto, current);
    const config: MailSenderConfig = {
      host: dto.host,
      port: dto.port,
      security: dto.security,
      allowSelfSigned: dto.allowSelfSigned,
      username: dto.username,
      password: password.plain,
      fromAddress: dto.fromAddress,
      fromName: dto.fromName,
    };
    // Вход на SMTP и шифрование — до транзакции. Выключенную почту не проверяем:
    // выключить её должно быть можно и тогда, когда сервер недоступен.
    if (dto.enabled) await this.verifyNew(config);
    const encrypted: EncryptedSecret | null | undefined =
      password.change === undefined ? undefined : password.change === null ? null : this.cipher.encrypt(MAIL_AAD, password.change);

    const saved = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const row = await this.repository.save(tx, {
        enabled: dto.enabled,
        host: dto.host,
        port: dto.port,
        security: dto.security,
        allowSelfSigned: dto.allowSelfSigned,
        username: dto.username,
        ...(encrypted !== undefined ? { password: encrypted } : {}),
        fromAddress: dto.fromAddress,
        fromName: dto.fromName,
        maxPerHour: dto.maxPerHour,
        updatedByUserId: actor.id,
      });
      // Без пароля (ADR-0034, п. 4): только сменён ли он.
      await this.audit.write(tx, {
        type: 'mail.settingsSaved',
        actor,
        params: {
          changes: UI_MESSAGES.notifications.mailSavedSummary({
            enabled: dto.enabled,
            host: dto.host,
            port: dto.port,
            fromAddress: dto.fromAddress,
            passwordChanged: encrypted !== undefined,
          }),
        },
      });
      return { result: row };
    });

    // Другие параметры — другой сервер: известное о прежнем к нему не относится.
    this.state.resetCalls();
    if (dto.enabled) this.state.record({ ok: true });
    this.apply(saved, { recreate: true });
    return this.view();
  }

  /** `POST /mail/settings/check`: вход на SMTP сейчас. Неудача — не ошибка запроса, а статус. */
  async check(): Promise<MailSettingsView> {
    this.apply(await this.repository.find(this.prisma));
    if (this.sender) {
      try {
        await this.sender.verify();
      } catch (error) {
        if (!isSmtpError(error)) throw error;
      }
    }
    return this.view();
  }

  /**
   * `POST /mail/settings/test`: проверочное письмо на любой адрес — мимо
   * получателей, но тем же отправителем, что и рассылка. Не больше
   * MAIL_TEST_LIMIT в час; неудача — ошибка запроса с понятной причиной.
   */
  async sendTest(dto: SendTestMailDto, actor: User): Promise<void> {
    this.apply(await this.repository.find(this.prisma));
    const sender = this.sender;
    if (!sender) throw new AppException('mail.notConfigured');
    // Считаются попытки, дошедшие до SMTP — и неудачные: перебор адресов тоже ограничен.
    this.takeTestSlot();

    const T = NOTIFICATION_MESSAGES.mailTest;
    const sentAt = T.sentAt(
      new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'medium', timeZone: this.timeZone }).format(new Date()),
    );
    try {
      await sender.send({
        to: dto.to,
        subject: T.subject,
        text: [T.title, '', T.body, '', sentAt].join('\n'),
        html: `<h2>${escapeHtml(T.title)}</h2><p>${escapeHtml(T.body)}</p><p>${escapeHtml(sentAt)}</p>`,
      });
    } catch (error) {
      if (!isSmtpError(error)) throw error;
      throw this.testFailure(error, dto.to);
    }

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, { type: 'mail.testSent', actor, params: { to: dto.to } });
      return { result: undefined };
    });
  }

  /** Включённый и настроенный отправитель; `null` — почта выключена, не настроена или пароль под чужим ключом. */
  activeSender(): MailSender | null {
    return this.sender;
  }

  /** Лимит писем в час из настроек — для темпа транспорта почты. */
  messagesPerHour(): number {
    return this.maxPerHour;
  }

  /**
   * Пароль для проверки входа и что сохранить:
   * - логина нет — вход без пароля, сохранённый пароль удаляется;
   * - пароль передан — он;
   * - не передан — прежний; его нет (или он под чужим ключом), а почту
   *   включают — `mail.passwordRequired`.
   */
  private passwordFor(
    dto: SaveMailSettingsDto,
    current: MailSettings | null,
  ): { plain: string | null; change: string | null | undefined } {
    if (dto.username === null) return { plain: null, change: current?.passwordCipher != null ? null : undefined };
    if (dto.password !== undefined) return { plain: dto.password, change: dto.password };
    const stored = current ? storedMailPassword(current) : null;
    if (stored && stored.keyId === this.cipher.keyId) {
      return { plain: this.cipher.decrypt(MAIL_AAD, stored), change: undefined };
    }
    if (dto.enabled) {
      throw new AppException('mail.passwordRequired', undefined, {
        fieldErrors: { password: formatErrorMessage('mail.passwordRequired') },
      });
    }
    return { plain: null, change: undefined };
  }

  /** Вход с новыми параметрами отдельным отправителем — без `onOutcome`: пробуемые параметры не статус почты. */
  private async verifyNew(config: MailSenderConfig): Promise<void> {
    const probe = new MailSender(config);
    try {
      await probe.verify();
    } catch (error) {
      if (!isSmtpError(error)) throw error;
      if (isSmtpAuthError(error)) {
        throw new AppException('mail.authFailed', undefined, {
          fieldErrors: { password: formatErrorMessage('mail.authFailed') },
        });
      }
      if (isCertificateError(error)) {
        const params = { host: config.host };
        throw new AppException('mail.certificateRejected', params, {
          fieldErrors: { allowSelfSigned: formatErrorMessage('mail.certificateRejected', params) },
        });
      }
      const params = { host: config.host, port: config.port };
      throw new AppException('mail.unreachable', params, {
        fieldErrors: { host: formatErrorMessage('mail.unreachable', params) },
      });
    } finally {
      probe.close();
    }
  }

  /** Отказ отправки проверочного письма → понятная ошибка; ответ сервера в неё не попадает. */
  private testFailure(error: Error, to: string): AppException {
    const kind = classifySmtpError(error).kind;
    if (isSmtpAuthError(error)) return new AppException('mail.authFailed');
    if (isCertificateError(error)) return new AppException('mail.certificateRejected', { host: this.hostForErrors });
    if (kind === 'recipientGone') {
      return new AppException('mail.recipientRejected', { to }, {
        fieldErrors: { to: formatErrorMessage('mail.recipientRejected', { to }) },
      });
    }
    if (kind === 'temporary') {
      return new AppException('mail.unreachable', { host: this.hostForErrors, port: this.portForErrors });
    }
    return new AppException('mail.sendFailed', { code: String(smtpErrorCode(error)) });
  }

  private takeTestSlot(now: number = Date.now()): void {
    this.testSentAt = this.testSentAt.filter((at) => now - at < MAIL_TEST_WINDOW_MS);
    if (this.testSentAt.length >= MAIL_TEST_LIMIT) {
      const minutes = Math.max(1, Math.ceil((this.testSentAt[0]! + MAIL_TEST_WINDOW_MS - now) / 60_000));
      throw new AppException('mail.testTooOften', { minutes });
    }
    this.testSentAt.push(now);
  }

  private configState(row: MailSettings | null) {
    return { configured: row !== null, enabled: row?.enabled ?? false, keyMismatch: row ? this.keyMismatch(row) : false };
  }

  private keyMismatch(row: MailSettings): boolean {
    return row.passwordKeyId !== null && row.passwordKeyId !== this.cipher.keyId;
  }

  /**
   * Состояние и отправитель — по строке настроек. Сохранение пересоздаёт
   * отправителя всегда (прежний пул закрывается), чтение — только если строка
   * изменилась.
   */
  private apply(row: MailSettings | null, options: { recreate?: boolean } = {}): void {
    this.state.setConfig(this.configState(row));
    this.maxPerHour = row?.maxPerHour ?? DEFAULT_MAIL_MAX_PER_HOUR;
    const config = row?.enabled && !this.keyMismatch(row) ? this.senderConfig(row) : null;
    if (!options.recreate && config && this.sender && sameConfig(this.senderConfigOf, config)) return;
    this.sender?.close();
    this.sender = config ? new MailSender(config, { onOutcome: (outcome) => this.state.record(outcome) }) : null;
    this.senderConfigOf = config;
  }

  private get hostForErrors(): string {
    return this.senderConfigOf?.host ?? '';
  }

  private get portForErrors(): number {
    return this.senderConfigOf?.port ?? 0;
  }

  private senderConfig(row: MailSettings): MailSenderConfig {
    const stored = storedMailPassword(row);
    return {
      host: row.host,
      port: row.port,
      security: row.security as MailSecurity,
      allowSelfSigned: row.allowSelfSigned,
      username: row.username,
      password: stored ? this.cipher.decrypt(MAIL_AAD, stored) : null,
      fromAddress: row.fromAddress,
      fromName: row.fromName,
    };
  }
}

function sameConfig(a: MailSenderConfig | null, b: MailSenderConfig): boolean {
  if (!a) return false;
  return (Object.keys(b) as (keyof MailSenderConfig)[]).every((key) => a[key] === b[key]);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
