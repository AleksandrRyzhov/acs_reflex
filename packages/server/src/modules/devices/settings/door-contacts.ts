import type { DoorContactType } from '@reflex/shared';

/**
 * Contact types on the terminal (ADR-0022) — the door sensor (`Door/param`
 * `magneticType`), the exit button (`openButtonType`) and the lock
 * (`Configuration/lockType` `status`), all named alike.
 *
 * Normally closed is `alwaysClose` — «Остается заблокированной» in the
 * terminal's own web interface, normally open is `alwaysOpen` («Остается
 * разблокированной»): the customer's reading of the terminal (2026-10-06).
 * That the hardware behaves so is still to be checked on site — ADR-0024,
 * «Что осталось открытым».
 */
export const DOOR_CONTACT_TO_ISAPI: Readonly<Record<DoorContactType, string>> = {
  normallyClosed: 'alwaysClose',
  normallyOpen: 'alwaysOpen',
};

/** The terminal's value → ours; `null` — not one of the two. */
export function doorContactFromIsapi(value: string): DoorContactType | null {
  if (value === DOOR_CONTACT_TO_ISAPI.normallyClosed) return 'normallyClosed';
  if (value === DOOR_CONTACT_TO_ISAPI.normallyOpen) return 'normallyOpen';
  return null;
}
