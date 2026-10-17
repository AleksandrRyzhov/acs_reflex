import { Injectable } from '@nestjs/common';
import type { TelegramBotErrorCode, TelegramBotStatus } from '@reflex/shared';
import type { TelegramApiError } from './telegram-api-error';
import type { TelegramCallOutcome } from './telegram-client';

/** Бот включён, вызовы были, удачных нет столько времени — health `telegram.unreachable` (ADR-0032, п. 10). */
export const TELEGRAM_UNREACHABLE_AFTER_MS = 15 * 60_000;

export interface TelegramBotConfigState {
  configured: boolean;
  enabled: boolean;
  /** Токен или прокси зашифрованы другим PIN_MASTER_KEY. */
  keyMismatch: boolean;
}

/**
 * Состояние бота в памяти (шаг 159): что в строке настроек (ставит
 * TelegramBotService при запуске и после каждого сохранения) и как прошли
 * последние вызовы Bot API (`onOutcome` клиентов). Health читает его без базы;
 * на SD-карту отсюда ничего не пишется.
 */
@Injectable()
export class TelegramBotState {
  private config: TelegramBotConfigState = { configured: false, enabled: false, keyMismatch: false };
  private lastOkAt: Date | null = null;
  private lastErrorCode: TelegramBotErrorCode | null = null;
  /** Первая неудача после последнего успеха — начало «нет связи». */
  private failingSince: Date | null = null;

  setConfig(config: TelegramBotConfigState): void {
    this.config = { ...config };
  }

  /** Новый токен — другой бот: известное о старом к нему не относится. */
  resetCalls(): void {
    this.lastOkAt = null;
    this.lastErrorCode = null;
    this.failingSince = null;
  }

  record(outcome: TelegramCallOutcome, at: Date = new Date()): void {
    if (outcome.ok) {
      this.lastOkAt = at;
      this.lastErrorCode = null;
      this.failingSince = null;
    } else {
      this.lastErrorCode = errorCode(outcome.error);
      this.failingSince ??= at;
    }
  }

  get keyMismatch(): boolean {
    return this.config.configured && this.config.keyMismatch;
  }

  /** Порядок важен: «нет токена» важнее ключа, чужой ключ — важнее «выключен». */
  status(): TelegramBotStatus {
    if (!this.config.configured) return 'off';
    if (this.config.keyMismatch) return 'keyMismatch';
    if (!this.config.enabled) return 'off';
    return this.lastErrorCode === null ? 'ok' : 'error';
  }

  /** Включён, токен есть и под текущим ключом — бот может отправлять (шаг 188). */
  isEnabled(): boolean {
    return this.config.configured && this.config.enabled && !this.config.keyMismatch;
  }

  /** Включён, вызовы были, удачного нет TELEGRAM_UNREACHABLE_AFTER_MS. */
  unreachable(now: Date = new Date()): boolean {
    if (this.status() !== 'error' || this.failingSince === null) return false;
    return now.getTime() - this.failingSince.getTime() >= TELEGRAM_UNREACHABLE_AFTER_MS;
  }

  calls(): { lastOkAt: Date | null; lastErrorCode: TelegramBotErrorCode | null } {
    return { lastOkAt: this.lastOkAt, lastErrorCode: this.lastErrorCode };
  }
}

function errorCode(error: TelegramApiError): TelegramBotErrorCode {
  if (error.kind === 'api' && error.code !== null) return error.code;
  return error.kind === 'timeout' ? 'timeout' : 'network';
}
