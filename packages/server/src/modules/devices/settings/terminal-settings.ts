/**
 * Door and terminal parameters on the terminal (step 121; stage2 plan,
 * «Настройки, сеть, управление дверью»): what the device's settings rows ask
 * for, as ISAPI resources, and how each one is brought to them —
 * **read the current object → compare the managed fields → write the whole
 * object back** only when they differ. A partial PUT keeps the rest on
 * F-KD-3323PMC (ADR-0011, п. 20), but not every firmware promises it, and
 * the full object costs one GET.
 *
 * The whole object goes back as it came, so fields we do not manage keep
 * their values — the super password, the duress password and the like
 * (`superPassword`, `stressPassword` of `Door/param`) included: they are
 * never changed, compared or logged, only carried (recon В14: «superPassword
 * comes in the GET and must go back unchanged»).
 *
 * Pure: the runtime (DeviceTerminalSettings) does the requests.
 */
import type { DeviceLanguage, DeviceVerifyMode, DoorContactType } from '@reflex/shared';
import { serializeXml, type XmlElement } from '../isapi/xml';

/** What the settings rows ask for; `null` — not managed, left as on the terminal. */
export type WantedTerminalSettings = {
  showName: boolean | null;
  verifyMode: DeviceVerifyMode | null;
  language: DeviceLanguage | null;
  doors: ReadonlyArray<WantedDoorSettings>;
};

export type WantedDoorSettings = {
  doorNo: number;
  openDuration: number | null;
  alarmTimeout: number | null;
  doorSensor: DoorContactType | null;
  exitButton: DoorContactType | null;
};

/** Our contact types → `Door/param` (`alwaysClose` — normally closed). */
const DOOR_CONTACT_TO_ISAPI: Readonly<Record<DoorContactType, string>> = {
  normallyClosed: 'alwaysClose',
  normallyOpen: 'alwaysOpen',
};

type FieldValue = string | number | boolean;

/**
 * One ISAPI object with the fields we manage in it. GET and PUT go to the
 * same path. JSON objects sit under `root` (`{"AcsCfg": {…}}`), XML ones are
 * the document's root element.
 */
export type SettingsResource =
  | { key: string; path: string; format: 'json'; root: string; fields: Readonly<Record<string, FieldValue>> }
  | { key: string; path: string; format: 'xml'; fields: Readonly<Record<string, string>> };

/**
 * The resources with at least one managed field, in a fixed order. Formats
 * are the terminal's (recon В1): `AcsCfg` and `CardReaderCfg` — JSON only,
 * `Door/param` and `DeviceLanguage` — XML only.
 *
 * `AcsCfg` holds the passage photo fields too: those are DevicePassagePhotos'
 * (step 102). Each writer reads and writes the object in ONE lane task, so
 * neither overwrites the other's change with a stale copy.
 */
export function settingsResources(wanted: WantedTerminalSettings): SettingsResource[] {
  const resources: SettingsResource[] = [];
  if (wanted.showName !== null) {
    resources.push({
      key: 'acsCfg',
      path: '/ISAPI/AccessControl/AcsCfg?format=json',
      format: 'json',
      root: 'AcsCfg',
      fields: { showName: wanted.showName },
    });
  }
  if (wanted.verifyMode !== null) {
    // Card reader 1 — the terminal's own reader (its face camera and card
    // reader are one «reader»); 2 is an external Wiegand one.
    resources.push({
      key: 'cardReader',
      path: '/ISAPI/AccessControl/CardReaderCfg/1?format=json',
      format: 'json',
      root: 'CardReaderCfg',
      fields: { defaultVerifyMode: wanted.verifyMode },
    });
  }
  for (const door of [...wanted.doors].sort((a, b) => a.doorNo - b.doorNo)) {
    const fields: Record<string, string> = {};
    if (door.openDuration !== null) fields.openDuration = String(door.openDuration);
    if (door.alarmTimeout !== null) fields.magneticAlarmTimeout = String(door.alarmTimeout);
    if (door.doorSensor !== null) fields.magneticType = DOOR_CONTACT_TO_ISAPI[door.doorSensor];
    if (door.exitButton !== null) fields.openButtonType = DOOR_CONTACT_TO_ISAPI[door.exitButton];
    if (Object.keys(fields).length === 0) continue;
    resources.push({ key: `door${door.doorNo}`, path: `/ISAPI/AccessControl/Door/param/${door.doorNo}`, format: 'xml', fields });
  }
  if (wanted.language !== null) {
    // A language change may make the terminal restart its interface or reboot
    // ("Reboot Required") — not seen on the live terminal, step 129.
    resources.push({ key: 'language', path: '/ISAPI/System/DeviceLanguage', format: 'xml', fields: { language: wanted.language } });
  }
  return resources;
}

/**
 * - `update`      — the body to PUT; `null` — the managed fields already match;
 * - `unsupported` — managed fields the terminal's object does not have: not
 *                   written, the rest of the object still is.
 */
export type ResourcePlan = { update: string | null; unsupported: string[] };

/** JSON: a field is ours to set only if the terminal has it, with a value of the same type. */
export function planJsonResource(body: unknown, root: string, fields: Readonly<Record<string, FieldValue>>): ResourcePlan {
  const current = isRecord(body) && isRecord(body[root]) ? body[root] : null;
  if (current === null) return { update: null, unsupported: Object.keys(fields) };
  const unsupported: string[] = [];
  const changes: Record<string, FieldValue> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (typeof current[field] !== typeof value) unsupported.push(field);
    else if (current[field] !== value) changes[field] = value;
  }
  if (Object.keys(changes).length === 0) return { update: null, unsupported };
  return { update: JSON.stringify({ [root]: { ...current, ...changes } }), unsupported };
}

/**
 * XML: the element must be in the terminal's object; its text is compared
 * trimmed. The tree read is changed in place and serialized whole — unknown
 * elements and the secrets go back as they came (xml.ts keeps them).
 */
export function planXmlResource(current: XmlElement, fields: Readonly<Record<string, string>>): ResourcePlan {
  const unsupported: string[] = [];
  let changed = false;
  for (const [field, value] of Object.entries(fields)) {
    const element = current.child(field);
    if (element === undefined) unsupported.push(field);
    else if (element.text.trim() !== value) {
      element.setText(value);
      changed = true;
    }
  }
  return { update: changed ? serializeXml(current) : null, unsupported };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
