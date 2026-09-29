/**
 * Intervals of the connection state machine (step 94). Constants with a DI
 * token (plan, «Эксплуатация»): tests set them to zero instead of waiting.
 */

/** DI token of the connection settings. */
export const DEVICE_CONNECTION_SETTINGS = Symbol('DEVICE_CONNECTION_SETTINGS');

export type DeviceConnectionSettings = {
  /** First pause after a failure; it doubles with each failure in a row. */
  backoffInitialMs: number;
  /** Upper bound of the pause (plan: "backoff с джиттером до 60 с"). */
  backoffMaxMs: number;
  /**
   * Offline this long before «связь потеряна» goes to the journal (plan,
   * «Аудит»: "офлайн после 2 мин") — a terminal rebooting or a switch
   * blinking must not litter the journal.
   */
  lostAuditDelayMs: number;
  /**
   * How often an online device is checked (one `deviceInfo`) when its event
   * stream brought nothing meanwhile — no stream (not adopted, poll only) or a
   * dead one; heartbeats of a live stream put the check off (step 101).
   * The terminal does not log our requests (ADR-0011, п. 10), so a check does
   * not push passages out of its journal.
   */
  livenessIntervalMs: number;
};

export const DEFAULT_DEVICE_CONNECTION_SETTINGS: DeviceConnectionSettings = {
  backoffInitialMs: 1_000,
  backoffMaxMs: 60_000,
  lostAuditDelayMs: 2 * 60_000,
  livenessIntervalMs: 30_000,
};

/**
 * Pause before attempt number `failures + 1`: exponential, capped, with
 * "equal jitter" — half fixed, half random. The fixed half keeps a pause from
 * collapsing to zero; the random half spreads 40 terminals behind one switch
 * so they do not all come back in the same second.
 */
export function backoffDelayMs(
  failures: number,
  settings: Pick<DeviceConnectionSettings, 'backoffInitialMs' | 'backoffMaxMs'>,
  random: () => number = Math.random,
): number {
  if (failures <= 0) return 0;
  // 2^30 is far past any cap; the exponent is bounded so it never overflows.
  const exponential = settings.backoffInitialMs * 2 ** Math.min(failures - 1, 30);
  const capped = Math.min(settings.backoffMaxMs, exponential);
  return Math.round(capped / 2 + (capped / 2) * random());
}
