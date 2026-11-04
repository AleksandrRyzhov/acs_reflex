import { SIP_REGISTRATION_GRACE_MS } from './sip-terminal-settings';

export { SIP_REGISTRATION_GRACE_MS };

/**
 * «Регистрации нет дольше 2×expires» (шаг 214). Часы — с первого наблюдения,
 * не с момента связи: после перезапуска сервера терминал может молчать до
 * `expires`, и 2×expires это перекрывает. В health уходит только признак, без id.
 */
export class SipRegistrationWatch {
  private readonly missingSince = new Map<string, number>();

  /** `missing` — принятый терминал домофона на связи и без регистрации. */
  observe(deviceId: string, missing: boolean, now: number): void {
    if (!missing) {
      this.missingSince.delete(deviceId);
      return;
    }
    if (!this.missingSince.has(deviceId)) this.missingSince.set(deviceId, now);
  }

  /** Устройства, которых больше нет в наблюдении, часы не копят. */
  retain(deviceIds: readonly string[]): void {
    const keep = new Set(deviceIds);
    for (const id of this.missingSince.keys()) if (!keep.has(id)) this.missingSince.delete(id);
  }

  stale(now: number, graceMs = SIP_REGISTRATION_GRACE_MS): boolean {
    for (const since of this.missingSince.values()) {
      if (now - since >= graceMs) return true;
    }
    return false;
  }
}
