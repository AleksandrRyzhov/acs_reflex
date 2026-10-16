import { Logger } from '@nestjs/common';
import type { MailSecurity } from '@reflex/shared';
import { randomUUID } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { classifySmtpError, isSmtpAuthError, smtpErrorCode, type SmtpErrorLike } from './classify-smtp-error';
import type { MailCallOutcome } from './mail-state';

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly attachments?: readonly { filename: string; contentType: string; content: Uint8Array; cid?: string }[];
}

/** Параметры SMTP-сервера с расшифрованным паролем — живут только в памяти. */
export interface MailSenderConfig {
  readonly host: string;
  readonly port: number;
  readonly security: MailSecurity;
  readonly allowSelfSigned: boolean;
  /** `null` — вход без пароля (релей организации). */
  readonly username: string | null;
  readonly password: string | null;
  readonly fromAddress: string;
  readonly fromName: string;
}

export interface MailSenderOptions {
  /** Итог каждого обращения к серверу — для состояния почты. Пробуемые параметры его не передают. */
  readonly onOutcome?: (outcome: MailCallOutcome) => void;
}

/** Ошибка nodemailer — объект с полями `code`/`responseCode`/`command`; всё прочее — не SMTP. */
export function isSmtpError(error: unknown): error is Error & SmtpErrorLike {
  return error instanceof Error && ('code' in error || 'responseCode' in error);
}

/**
 * Отправитель писем (шаг 169; ADR-0034, п. 4, 9) поверх nodemailer: пул из двух
 * SMTP-соединений, журнал nodemailer выключен — ни писем, ни пароля в логе.
 * Ошибка SMTP пробрасывается как есть (её класс — `classifySmtpError`); в лог —
 * только код ответа и класс: текст ответа сервера содержит адреса.
 */
export class MailSender {
  private readonly logger = new Logger(MailSender.name);
  private readonly transport: Transporter;

  constructor(
    private readonly config: MailSenderConfig,
    private readonly options: MailSenderOptions = {},
  ) {
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === 'tls',
      requireTLS: config.security === 'starttls',
      ...(config.username !== null ? { auth: { user: config.username, pass: config.password ?? '' } } : {}),
      pool: true,
      maxConnections: 2,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      tls: { rejectUnauthorized: !config.allowSelfSigned, minVersion: 'TLSv1.2' },
      logger: false,
      debug: false,
    });
  }

  /** Вход на SMTP без отправки. */
  async verify(): Promise<void> {
    try {
      await this.transport.verify();
      this.options.onOutcome?.({ ok: true });
    } catch (error) {
      throw this.failed('verify', error);
    }
  }

  async send(message: MailMessage): Promise<{ messageId: string }> {
    const messageId = `<${randomUUID()}@${domainOf(this.config.fromAddress)}>`;
    try {
      await this.transport.sendMail({
        from: { name: this.config.fromName, address: this.config.fromAddress },
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        messageId,
        headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
        ...(message.attachments
          ? {
              attachments: message.attachments.map((attachment) => ({
                filename: attachment.filename,
                contentType: attachment.contentType,
                content: Buffer.from(attachment.content),
                ...(attachment.cid !== undefined ? { cid: attachment.cid } : {}),
              })),
            }
          : {}),
      });
      this.options.onOutcome?.({ ok: true });
      return { messageId };
    } catch (error) {
      throw this.failed('send', error);
    }
  }

  /** Закрыть пул соединений: настройки сохранены заново или сервер останавливается. */
  close(): void {
    this.transport.close();
  }

  private failed(operation: 'verify' | 'send', error: unknown): unknown {
    if (!isSmtpError(error)) return error;
    const code = smtpErrorCode(error);
    this.options.onOutcome?.({ ok: false, code, authFailed: isSmtpAuthError(error) });
    // Только код и класс: ни ответа сервера, ни адресов.
    this.logger.warn(`SMTP ${operation} failed: ${classifySmtpError(error).kind} ${code}`);
    return error;
  }
}

/** Домен адреса отправителя — для Message-ID. */
function domainOf(address: string): string {
  return address.slice(address.lastIndexOf('@') + 1);
}
