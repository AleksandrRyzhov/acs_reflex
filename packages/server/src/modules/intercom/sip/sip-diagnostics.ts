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
}

export interface SipDiagnosticsView {
  registeredUntil: string | null;
  line: string;
  dropped: number;
}

@Injectable()
export class SipDiagnostics {
  private source: SipDiagnosticsSource | null = null;

  bind(next: SipDiagnosticsSource | null): void {
    this.source = next;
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
