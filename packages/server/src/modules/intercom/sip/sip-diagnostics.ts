import { Injectable } from '@nestjs/common';
import { UI_MESSAGES } from '@reflex/shared';
import { sipRegistrationLine } from './sip-registrar';

/**
 * Состояние SIP-станции для диагностики устройства. Свой экземпляр на приложение:
 * два тестовых приложения в одном процессе не делят регистрацию и счётчик.
 */
export interface SipDiagnosticsSource {
  registration(deviceId: string): { expiresAt: number } | null;
  readonly dropped: number;
  now(): number;
  /** Сокет слушает. Ложь — привязка не удалась, сервер при этом работает. */
  readonly listening: boolean;
  /** Порт, который занял сокет. `0` — станция не слушает. Терминалу пишем его, а не `INTERCOM_SIP_PORT`, если тот был `0`. */
  readonly boundPort: number;
}

export type SipAccountListener = (deviceId: string) => Promise<void>;

export interface SipDiagnosticsView {
  registeredUntil: string | null;
  line: string;
  dropped: number;
}

@Injectable()
export class SipDiagnostics {
  private source: SipDiagnosticsSource | null = null;
  private accountListener: SipAccountListener | null = null;

  bind(next: SipDiagnosticsSource | null): void {
    this.source = next;
  }

  /** Станция подписывается, чтобы подхватить учётку до PUT SIP/1. `null` — снять. */
  onAccount(listener: SipAccountListener | null): void {
    this.accountListener = listener;
  }

  /** Дождаться, пока станция увидит учётку. Слушателя нет — нечего ждать. */
  accountReady(deviceId: string): Promise<void> {
    return this.accountListener?.(deviceId) ?? Promise.resolve();
  }

  get listening(): boolean {
    return this.source?.listening ?? false;
  }

  get boundPort(): number {
    return this.source?.boundPort ?? 0;
  }

  registered(deviceId: string): boolean {
    if (!this.source?.listening) return false;
    const expiresAt = this.source.registration(deviceId)?.expiresAt ?? null;
    return expiresAt !== null && expiresAt > this.source.now();
  }

  boundTo(candidate: SipDiagnosticsSource): boolean {
    return this.source === candidate;
  }

  view(deviceId: string): SipDiagnosticsView {
    if (!this.source) {
      return { registeredUntil: null, line: sipRegistrationLine(null, 0), dropped: 0 };
    }
    if (!this.source.listening) {
      return { registeredUntil: null, line: UI_MESSAGES.intercom.sipNotListening, dropped: this.source.dropped };
    }
    const now = this.source.now();
    const expiresAt = this.source.registration(deviceId)?.expiresAt ?? null;
    const active = expiresAt !== null && expiresAt > now;
    return {
      registeredUntil: active ? new Date(expiresAt).toISOString() : null,
      line: sipRegistrationLine(expiresAt, now),
      dropped: this.source.dropped,
    };
  }
}
