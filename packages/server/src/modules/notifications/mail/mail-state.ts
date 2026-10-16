import { Injectable } from '@nestjs/common';
import type { MailErrorCode, MailStatus } from '@reflex/shared';

/** Почта включена, попытки были, удачных нет столько времени — health `mail.unreachable` (шаг 169, п. 6). */
export const MAIL_UNREACHABLE_AFTER_MS = 30 * 60_000;

export interface MailConfigState {
  configured: boolean;
  enabled: boolean;
  /** Пароль зашифрован другим PIN_MASTER_KEY. */
  keyMismatch: boolean;
}

/** Итог обращения к SMTP-серверу (вход или отправка). */
export type MailCallOutcome = { ok: true } | { ok: false; code: MailErrorCode; authFailed: boolean };

/**
 * Состояние почты в памяти (шаг 169) — как TelegramBotState: что в строке
 * настроек (ставит MailSettingsService) и как прошли последние обращения к
 * SMTP (`onOutcome` отправителя). Health читает его без базы; на SD-карту
 * отсюда ничего не пишется.
 */
@Injectable()
export class MailState {
  private config: MailConfigState = { configured: false, enabled: false, keyMismatch: false };
  private lastOkAt: Date | null = null;
  private lastErrorCode: MailErrorCode | null = null;
  private lastAuthFailed = false;
  /** Первая неудача после последнего успеха — начало «нет связи». */
  private failingSince: Date | null = null;

  setConfig(config: MailConfigState): void {
    this.config = { ...config };
  }

  /** Другой сервер или ящик: известное о прежнем к нему не относится. */
  resetCalls(): void {
    this.lastOkAt = null;
    this.lastErrorCode = null;
    this.lastAuthFailed = false;
    this.failingSince = null;
  }

  record(outcome: MailCallOutcome, at: Date = new Date()): void {
    if (outcome.ok) {
      this.lastOkAt = at;
      this.lastErrorCode = null;
      this.lastAuthFailed = false;
      this.failingSince = null;
    } else {
      this.lastErrorCode = outcome.code;
      this.lastAuthFailed = outcome.authFailed;
      this.failingSince ??= at;
    }
  }

  get keyMismatch(): boolean {
    return this.config.configured && this.config.keyMismatch;
  }

  /** Порядок как у бота: «не настроена» важнее ключа, чужой ключ — важнее «выключена». */
  status(): MailStatus {
    if (!this.config.configured) return 'off';
    if (this.config.keyMismatch) return 'keyMismatch';
    if (!this.config.enabled) return 'off';
    return this.lastErrorCode === null ? 'ok' : 'error';
  }

  /** Последнее обращение — отказ входа (530/534/535): health `mail.authFailed`. */
  authFailed(): boolean {
    return this.status() === 'error' && this.lastAuthFailed;
  }

  /** Включена, попытки были, удачной нет MAIL_UNREACHABLE_AFTER_MS. Отказ входа — отдельная проблема. */
  unreachable(now: Date = new Date()): boolean {
    if (this.status() !== 'error' || this.lastAuthFailed || this.failingSince === null) return false;
    return now.getTime() - this.failingSince.getTime() >= MAIL_UNREACHABLE_AFTER_MS;
  }

  calls(): { lastOkAt: Date | null; lastErrorCode: MailErrorCode | null } {
    return { lastOkAt: this.lastOkAt, lastErrorCode: this.lastErrorCode };
  }
}
