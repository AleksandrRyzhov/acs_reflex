import { UI_MESSAGES } from '@reflex/shared';

/**
 * Регистрация терминала — только в памяти (шаг 213): на SD её не пишут.
 * Срок — как в REGISTER, уже ограниченный 3600 с. `0` снимает привязку.
 */

interface Binding {
  contact: string;
  expiresAt: number;
}

export class SipRegistrar {
  private readonly bindings = new Map<string, Binding>();

  set(deviceId: string, contact: string, seconds: number, now: number): void {
    if (seconds <= 0) {
      this.bindings.delete(deviceId);
      return;
    }
    this.bindings.set(deviceId, { contact, expiresAt: now + seconds * 1000 });
  }

  active(deviceId: string, now: number): Binding | null {
    const binding = this.bindings.get(deviceId);
    if (!binding || binding.expiresAt <= now) {
      if (binding) this.bindings.delete(deviceId);
      return null;
    }
    return binding;
  }
}

/** «SIP: зарегистрирован до 14:05» или «нет регистрации». Время — местное, часы и минуты. */
export function sipRegistrationLine(expiresAt: number | null, now: number): string {
  if (expiresAt === null || expiresAt <= now) return UI_MESSAGES.intercom.sipNotRegistered;
  const date = new Date(expiresAt);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return UI_MESSAGES.intercom.sipRegisteredUntil(`${hh}:${mm}`);
}
