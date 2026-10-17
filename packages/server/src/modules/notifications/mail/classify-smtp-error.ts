import type { MailErrorCode } from '@reflex/shared';
import { DeliveryError } from '../delivery/delivery-types';

/**
 * Поля ошибки nodemailer, по которым она классифицируется. Текст ответа сервера
 * (`response`) только проверяется на «user unknown» — никуда не копируется.
 */
export interface SmtpErrorLike {
  /** Код nodemailer: `ECONNECTION`, `ETIMEDOUT`, `EAUTH`, `EENVELOPE`… */
  readonly code?: string | undefined;
  /** Код ответа SMTP-сервера. */
  readonly responseCode?: number | undefined;
  /** Команда, на которую пришёл отказ: `RCPT TO`, `MAIL FROM`, `DATA`, `AUTH PLAIN`, `CONN`. */
  readonly command?: string | undefined;
  readonly message?: string | undefined;
  readonly response?: string | undefined;
}

/** Отказ входа: 530 — нужен вход, 534 — нужен пароль приложения, 535 — логин или пароль неверны. */
const AUTH_CODES = new Set([530, 534, 535]);
/** «Такого адреса нет». */
const RECIPIENT_GONE_CODES = new Set([550, 551, 553]);
/**
 * Отказ проверки сертификата. nodemailer заменяет код исходной ошибки TLS своим
 * (`ESOCKET`/`ETLS`), поэтому вид узнаётся по тексту ошибки сокета — это текст
 * Bun/Node о сертификате, а не ответ почтового сервера.
 */
const CERTIFICATE_PATTERN = /certificate|self[- ]signed|altname|unable to verify/i;

/**
 * Вид сбоя SMTP — для журнала отправки, состояния почты и ошибок API:
 * код ответа сервера или `network` / `timeout` / `certificate`.
 */
export function smtpErrorCode(error: SmtpErrorLike): MailErrorCode {
  if (typeof error.responseCode === 'number' && error.responseCode >= 400) return error.responseCode;
  if (error.code === 'ETIMEDOUT') return 'timeout';
  if (isCertificateError(error)) return 'certificate';
  return 'network';
}

/** Отказ входа на SMTP: ответ 530/534/535 или ошибка входа nodemailer без кода ответа. */
export function isSmtpAuthError(error: SmtpErrorLike): boolean {
  if (typeof error.responseCode === 'number') return AUTH_CODES.has(error.responseCode);
  return error.code === 'EAUTH' || error.code === 'ENOAUTH';
}

export function isCertificateError(error: SmtpErrorLike): boolean {
  if (typeof error.responseCode === 'number') return false;
  return (error.code === 'ESOCKET' || error.code === 'ETLS') && CERTIFICATE_PATTERN.test(error.message ?? '');
}

/**
 * Ошибка SMTP → класс ошибки очереди (шаг 169, п. 5; ADR-0034, п. 8). Чистая:
 * ответ сервера читается только по коду, кроме «user unknown» в 5xx на RCPT TO.
 *
 * Шаг 186 (ADR-0035, п. 6): беда сервера, а не адреса, — `channelUnavailable`
 * (пауза всего канала), беда одного адреса — `temporary` (отсрочка получателя).
 *
 * - сеть, DNS, обрыв, таймаут, 421 — `channelUnavailable`;
 * - 530, 534, 535 — `channelUnavailable` (вход не принят);
 * - сертификат не принят — `channelUnavailable`: каждое письмо упрётся в него же;
 * - 450, 451, 452, прочие 4xx — `temporary`;
 * - 550, 551, 553 и «user unknown» в 5xx на `RCPT TO` — `recipientGone('blocked')`;
 *   те же коды на `MAIL FROM` или после `DATA` — `rejected`: не принят отправитель
 *   или письмо, а не адрес получателя;
 * - 552 и прочие 5xx — `rejected`.
 */
export function classifySmtpError(error: SmtpErrorLike): DeliveryError {
  const code = String(smtpErrorCode(error));
  const responseCode = error.responseCode;
  if (typeof responseCode !== 'number' || responseCode < 400) {
    if (isSmtpAuthError(error)) return DeliveryError.channelUnavailable('auth');
    if (isCertificateError(error)) return DeliveryError.channelUnavailable(code);
    if (error.code === 'EENVELOPE' || error.code === 'EMESSAGE') return DeliveryError.rejected(error.code.toLowerCase());
    // Соединение, DNS, сокет, обрыв, таймаут.
    return DeliveryError.channelUnavailable(code);
  }
  // 421 — сервер закрывает соединение: недоступен для всех.
  if (responseCode === 421) return DeliveryError.channelUnavailable(code);
  // 450, 451, 452 и прочие 4xx: этот адрес — повторить позже.
  if (responseCode < 500) return DeliveryError.temporary(code);
  if (AUTH_CODES.has(responseCode)) return DeliveryError.channelUnavailable(code);
  if (isRecipientCommand(error.command)) {
    if (RECIPIENT_GONE_CODES.has(responseCode) || /user unknown/i.test(error.response ?? '')) {
      return DeliveryError.recipientGone('blocked', code);
    }
  }
  return DeliveryError.rejected(code);
}

function isRecipientCommand(command: string | undefined): boolean {
  return command?.toUpperCase().startsWith('RCPT') ?? false;
}
