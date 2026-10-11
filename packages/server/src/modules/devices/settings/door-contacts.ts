import type { DoorContactType } from '@reflex/shared';

/** Контакт двери в наших параметрах: датчик, кнопка выхода, замок. */
export type DoorContactField = 'doorSensor' | 'exitButton' | 'lock';

/**
 * !!! НЕ МЕНЯТЬ соответствие датчика (doorSensor) — оно обратное НАРОЧНО. Проверено заказчиком на
 * !!! живом терминале 2026-10-09 (шаг 139, разведка В21). «Выровнять» с кнопкой — сломать двери.
 *
 * Contact types on the terminal (ADR-0022) — the door sensor (`Door/param`
 * `magneticType`), the exit button (`openButtonType`) and the lock
 * (`Configuration/lockType` `status`), all with the values `alwaysClose` /
 * `alwaysOpen` («Остается заблокированной» / «Остается разблокированной» in
 * the terminal's web interface).
 *
 * Кнопка: НО — `alwaysOpen`, НЗ — `alwaysClose`, как названо (живой терминал,
 * шаг 139: при `alwaysOpen` нормально разомкнутая кнопка открывает замок при
 * нажатии). **Датчик — наоборот**: у F-KD-3323PMC V4.48.40 при `alwaysClose`
 * замкнутый геркон — «взлом», разомкнутый — «закрыта»; нормально замкнутому
 * датчику (замкнут — дверь закрыта) нужен `alwaysOpen` (разведка В21). Замок
 * — по названию, проверен заказчиком там же.
 */
const BY_NAME: Readonly<Record<DoorContactType, string>> = { normallyClosed: 'alwaysClose', normallyOpen: 'alwaysOpen' };
const SENSOR: Readonly<Record<DoorContactType, string>> = { normallyClosed: 'alwaysOpen', normallyOpen: 'alwaysClose' };

export const DOOR_CONTACT_TO_ISAPI: Readonly<Record<DoorContactField, Readonly<Record<DoorContactType, string>>>> = {
  doorSensor: SENSOR,
  exitButton: BY_NAME,
  lock: BY_NAME,
};

/** The terminal's value → ours; `null` — not one of the two. */
export function doorContactFromIsapi(field: DoorContactField, value: string): DoorContactType | null {
  const mapping = DOOR_CONTACT_TO_ISAPI[field];
  if (value === mapping.normallyClosed) return 'normallyClosed';
  if (value === mapping.normallyOpen) return 'normallyOpen';
  return null;
}
