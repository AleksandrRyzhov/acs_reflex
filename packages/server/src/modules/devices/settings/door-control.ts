/**
 * Pure part of door control and reboot (step 120; stage2 plan, «Настройки,
 * сеть, управление дверью»): the ISAPI requests, no I/O.
 */
import type { DoorCommand } from '@reflex/shared';
import { el, serializeXml } from '../isapi/xml';

/**
 * The door of a terminal. F-KD-3323PMC has one (recon
 * `door/remoteControl-capabilities.xml`: `doorNo` 1…1), and the door settings
 * are read at `Door/param/1` too (device-capabilities.ts). Not a column of
 * `device_capabilities`: that row is re-read only when the firmware changes,
 * so a new column would stay NULL on every device already connected. A
 * controller with several doors is outside stage 2 (one door per device).
 */
export const DOOR_NO = 1;

/**
 * Our commands → `RemoteControlDoor.cmd` (recon: `open,close,alwaysOpen,alwaysClose`).
 *
 * «Обычный режим» is `close`: there is no `resume`/`normal` command in the
 * terminal's list, and in ISAPI `close` locks the door back to the access
 * rules, ending `alwaysOpen` / `alwaysClose`. Recon sent only `open`
 * (stream-alert.log.md, event 3/0x400); that `close` ends a hold on THIS
 * firmware is to be confirmed on the live terminal (step 129, ADR-0011 «Что
 * осталось открытым»). Which command the terminal supports is not checked
 * beforehand: one it does not have comes back `notSupport` →
 * `device.notSupported`, the operator sees it at once.
 */
const ISAPI_DOOR_COMMANDS: Readonly<Record<DoorCommand, string>> = {
  open: 'open',
  holdOpen: 'alwaysOpen',
  holdClosed: 'alwaysClose',
  normal: 'close',
};

export const DOOR_CONTROL_PATH = `/ISAPI/AccessControl/RemoteControl/door/${DOOR_NO}`;

/** `PUT` without a body; the answer may be ResponseStatus 7 «Reboot Required» — a success all the same. */
export const REBOOT_PATH = '/ISAPI/System/reboot';

/** XML only (recon В1: `RemoteControl` ignores `?format=json`); the same shape recon opened the door with. */
export function doorControlBody(command: DoorCommand): string {
  return serializeXml(
    el('RemoteControlDoor', [el('cmd', ISAPI_DOOR_COMMANDS[command])], [
      { name: 'version', value: '2.0' },
      { name: 'xmlns', value: 'http://www.isapi.org/ver20/XMLSchema' },
    ]),
  );
}
