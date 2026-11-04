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
import {
  DEVICE_FACE_DISTANCES,
  DEVICE_LANGUAGES,
  DEVICE_VERIFY_MODES,
  type DeviceFaceDistance,
  type DeviceLanguage,
  type DeviceSettingsReading,
  type DeviceVerifyMode,
  type DoorContactType,
} from '@reflex/shared';
import { serializeXml, type XmlElement } from '../isapi/xml';
import { DOOR_CONTACT_TO_ISAPI, doorContactFromIsapi, type DoorContactField } from './door-contacts';
import { recognitionFields, xmlAt, type RecognitionValues } from './recognition-settings';

/** The settings' ISAPI objects. Formats are the terminal's (recon В1). */
export const SETTINGS_PATHS = {
  acsCfg: '/ISAPI/AccessControl/AcsCfg?format=json',
  // Card reader 1 — the terminal's own reader (its face camera and card
  // reader are one «reader»); 2 is an external Wiegand one.
  cardReader: '/ISAPI/AccessControl/CardReaderCfg/1?format=json',
  door: (doorNo: number) => `/ISAPI/AccessControl/Door/param/${doorNo}`,
  // The door is a query parameter here, as the terminal's own web interface sends it.
  lockType: (doorNo: number) => `/ISAPI/AccessControl/Configuration/lockType?format=json&doorID=${doorNo}`,
  language: '/ISAPI/System/DeviceLanguage',
  faceCompare: '/ISAPI/AccessControl/FaceCompareCond',
  // Eco mode sits here, next to the camera and screen fields we do not manage (recon В19).
  identityTerminal: '/ISAPI/AccessControl/IdentityTerminal',
  maskDetection: '/ISAPI/AccessControl/maskDetection?format=json',
  // Типы карт считывателя (разведка В20): список по `cardType`, NFC, шифрование NFC (без корневого ключа), M1 — только XML.
  rfCard: '/ISAPI/AccessControl/Configuration/RFCardCfg?format=json',
  nfc: '/ISAPI/AccessControl/Configuration/NFCCfg?format=json',
  nfcEncryption: '/ISAPI/AccessControl/NFCMgr/NFCEncryptionParams?format=json',
  m1CardEncrypt: '/ISAPI/AccessControl/M1CardEncryptCfg',
} as const;

/**
 * Held on every adopted terminal whatever the operator chose — not settings
 * of the form (customer, 2026-10-07): a face already given to someone else is
 * refused (`faceDuplicateCheckEnabled`), the main screen is the intercom one
 * (`showMode`). Written where the terminal has the field, silently left out
 * where it does not; brought on adoption, on each connection and hourly, as
 * the rest — кроме карт: те только на подключение (cardSettingsResources).
 */
/**
 * 1 — прежний набор постоянных настроек. 2 — шаг 214, приоритет вызова.
 * Смена заставляет уже принятый терминал перезалить их на следующем проходе.
 */
export const FIXED_TERMINAL_SETTINGS_VERSION = 2;

export const FIXED_TERMINAL_SETTINGS = {
  acsCfg: { faceDuplicateCheckEnabled: true },
  identityTerminal: { showMode: 'intercom' },
  // Карты (заказчик, 2026-10-09, шаг 139): EM и M1 — по номеру, без шифрования сектора; CPU — тоже
  // (заказчик, 2026-10-17: банковские карты; выключенный даёт отказ `0x5/0xaa`). DESFire и FeliCa
  // выключены — включённый DESFire без ключей отвечает на чужую карту `0x5/0xbc`, а не отказом.
  cardTypes: { EMCard: true, M1Card: true, CPUCard: true, DesfireCard: false, FelicaCard: false },
  nfc: { enable: true },
  nfcEncryption: { enabled: false },
  m1CardEncrypt: { enable: 'false', sectionID: '13' },
} as const;

/** What the settings rows ask for; `null` — not managed, left as on the terminal. */
export type WantedTerminalSettings = {
  showName: boolean | null;
  verifyMode: DeviceVerifyMode | null;
  language: DeviceLanguage | null;
  faceDistance: DeviceFaceDistance | null;
  doors: ReadonlyArray<WantedDoorSettings>;
  /** Face recognition, eco mode, mask (recognition-settings.ts). */
  recognition: RecognitionValues;
};

export type WantedDoorSettings = {
  doorNo: number;
  openDuration: number | null;
  alarmTimeout: number | null;
  doorSensor: DoorContactType | null;
  exitButton: DoorContactType | null;
  lock: DoorContactType | null;
};


type FieldValue = string | number | boolean;

/**
 * One ISAPI object with the fields we manage in it. GET and PUT go to the
 * same path. JSON objects sit under `root` (`{"AcsCfg": {…}}`), XML ones are
 * the document's root element.
 *
 * `optional` — у прошивки объекта может не быть: GET с отказом-статусом
 * (404 и т. п.) — не ошибка, объект пропускается (постоянные настройки карт).
 */
export type SettingsResource =
  | {
      key: string;
      path: string;
      format: 'json';
      /** `null` — поля лежат на верхнем уровне (`{"enabled": false}`, `NFCEncryptionParams`). */
      root: string | null;
      fields: Readonly<Record<string, FieldValue>>;
      /** Written where the terminal has them, otherwise left out silently (passage photos «off»). */
      optionalFields?: Readonly<Record<string, FieldValue>>;
      optional?: boolean;
    }
  | {
      key: string;
      path: string;
      format: 'xml';
      fields: Readonly<Record<string, string>>;
      optionalFields?: Readonly<Record<string, string>>;
      optional?: boolean;
    }
  | {
      key: string;
      path: string;
      /**
       * JSON-массив под `root`, элементы различаются полем `match`; ключ в
       * `fields`/`optionalFields` — значение `match`, значение — поле `value`
       * этого элемента (`RFCardCfg`: `{"cardType": "M1Card", "enabled": true}`).
       */
      format: 'jsonList';
      root: string;
      match: string;
      value: string;
      fields: Readonly<Record<string, FieldValue>>;
      optionalFields?: Readonly<Record<string, FieldValue>>;
      optional?: boolean;
    };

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
  // Recognition fields join the objects they share with the other settings.
  const recognition = recognitionFields(wanted.recognition);
  const acsCfg = { ...(wanted.showName !== null && { showName: wanted.showName }), ...recognition.json.acsCfg };
  // Always: the fixed fields (FIXED_TERMINAL_SETTINGS) are in it.
  resources.push({
    key: 'acsCfg',
    path: SETTINGS_PATHS.acsCfg,
    format: 'json',
    root: 'AcsCfg',
    fields: acsCfg,
    optionalFields: FIXED_TERMINAL_SETTINGS.acsCfg,
  });
  const cardReader = { ...(wanted.verifyMode !== null && { defaultVerifyMode: wanted.verifyMode }), ...recognition.json.cardReader };
  if (Object.keys(cardReader).length > 0) {
    resources.push({ key: 'cardReader', path: SETTINGS_PATHS.cardReader, format: 'json', root: 'CardReaderCfg', fields: cardReader });
  }
  for (const door of [...wanted.doors].sort((a, b) => a.doorNo - b.doorNo)) {
    const fields: Record<string, string> = {};
    if (door.openDuration !== null) fields.openDuration = String(door.openDuration);
    if (door.alarmTimeout !== null) fields.magneticAlarmTimeout = String(door.alarmTimeout);
    if (door.doorSensor !== null) fields.magneticType = DOOR_CONTACT_TO_ISAPI.doorSensor[door.doorSensor];
    if (door.exitButton !== null) fields.openButtonType = DOOR_CONTACT_TO_ISAPI.exitButton[door.exitButton];
    if (Object.keys(fields).length > 0) {
      resources.push({ key: `door${door.doorNo}`, path: SETTINGS_PATHS.door(door.doorNo), format: 'xml', fields });
    }
    if (door.lock !== null) {
      resources.push({
        key: `lock${door.doorNo}`,
        path: SETTINGS_PATHS.lockType(door.doorNo),
        format: 'json',
        root: 'LockType',
        fields: { status: DOOR_CONTACT_TO_ISAPI.lock[door.lock] },
      });
    }
  }
  if (wanted.language !== null) {
    // A language change may make the terminal restart its interface or reboot
    // ("Reboot Required") — not seen on the live terminal, step 129.
    resources.push({ key: 'language', path: SETTINGS_PATHS.language, format: 'xml', fields: { language: wanted.language } });
  }
  // The recognition borders (`leftBorder`…, the «recognition area») stay as the installer set them.
  const faceCompare = { ...(wanted.faceDistance !== null && { maxDistance: wanted.faceDistance }), ...recognition.xml.faceCompare };
  if (Object.keys(faceCompare).length > 0) {
    resources.push({ key: 'faceCompare', path: SETTINGS_PATHS.faceCompare, format: 'xml', fields: faceCompare });
  }
  // Always: the main screen mode is fixed. Camera and the other screen fields go back as they came.
  resources.push({
    key: 'identityTerminal',
    path: SETTINGS_PATHS.identityTerminal,
    format: 'xml',
    fields: recognition.xml.identityTerminal,
    optionalFields: FIXED_TERMINAL_SETTINGS.identityTerminal,
  });
  if (Object.keys(recognition.json.maskDetection).length > 0) {
    resources.push({
      key: 'maskDetection',
      path: SETTINGS_PATHS.maskDetection,
      format: 'json',
      root: 'MaskDetection',
      fields: recognition.json.maskDetection,
    });
  }
  return resources;
}

/**
 * Настройки карт (FIXED_TERMINAL_SETTINGS, заказчик 2026-10-09): не параметры
 * оператора — ни в форме, ни в журнале. Выставляются один раз на подключение
 * принятого терминала (принятие, переподключение), а не каждый час и не при
 * сохранении параметров: DeviceTerminalSettings. Четыре GET по 5–28 мс
 * (разведка В20) — запись только разошедшегося объекта; у прошивки без
 * объекта или без типа карты — молча пропускается.
 */
export function cardSettingsResources(): SettingsResource[] {
  const fixed = FIXED_TERMINAL_SETTINGS;
  return [
    {
      key: 'rfCard',
      path: SETTINGS_PATHS.rfCard,
      format: 'jsonList',
      root: 'RFCardCfg',
      match: 'cardType',
      value: 'enabled',
      fields: {},
      optionalFields: fixed.cardTypes,
      optional: true,
    },
    { key: 'nfc', path: SETTINGS_PATHS.nfc, format: 'json', root: 'NFCCfg', fields: {}, optionalFields: fixed.nfc, optional: true },
    {
      key: 'nfcEncryption',
      path: SETTINGS_PATHS.nfcEncryption,
      format: 'json',
      root: null,
      fields: {},
      optionalFields: fixed.nfcEncryption,
      optional: true,
    },
    {
      key: 'm1CardEncrypt',
      path: SETTINGS_PATHS.m1CardEncrypt,
      format: 'xml',
      fields: {},
      optionalFields: fixed.m1CardEncrypt,
      optional: true,
    },
  ];
}

/**
 * The operator's save (written at once, not on the next tick): the settings'
 * resources plus the passage photos in the same `AcsCfg` — one read and one
 * write of the object. «On» needs `uploadVerificationPic`; «off» on a
 * terminal without it is nothing to write. `saveVerificationPic` follows
 * where the terminal has it (as DevicePassagePhotos does).
 */
export function savedSettingsResources(wanted: WantedTerminalSettings, passagePhotos: boolean): SettingsResource[] {
  const all = settingsResources(wanted);
  const acsCfg = all.find((resource) => resource.key === 'acsCfg');
  const resources = all.filter((resource) => resource !== acsCfg);
  resources.unshift({
    key: 'acsCfg',
    path: SETTINGS_PATHS.acsCfg,
    format: 'json',
    root: 'AcsCfg',
    fields: {
      ...acsCfg?.fields,
      ...(passagePhotos && { uploadVerificationPic: true }),
    },
    optionalFields: {
      ...FIXED_TERMINAL_SETTINGS.acsCfg,
      ...(passagePhotos ? { saveVerificationPic: true } : { uploadVerificationPic: false, saveVerificationPic: false }),
    },
  });
  return resources;
}

type ReadValues = DeviceSettingsReading['values'];

/** `AcsCfg`: show the name; passage photos — `uploadVerificationPic`, the one that matters (ADR-0017). */
export function readAcsCfg(body: unknown): Pick<ReadValues, 'showName' | 'passagePhotos'> {
  const cfg = isRecord(body) && isRecord(body.AcsCfg) ? body.AcsCfg : {};
  return {
    showName: typeof cfg.showName === 'boolean' ? cfg.showName : null,
    passagePhotos: typeof cfg.uploadVerificationPic === 'boolean' ? cfg.uploadVerificationPic : null,
  };
}

/** `CardReaderCfg`: a mode outside our list (fingerprint, iris…) reads as `null`. */
export function readCardReader(body: unknown): DeviceVerifyMode | null {
  const cfg = isRecord(body) && isRecord(body.CardReaderCfg) ? body.CardReaderCfg : {};
  const mode = cfg.defaultVerifyMode;
  return typeof mode === 'string' && (DEVICE_VERIFY_MODES as readonly string[]).includes(mode) ? (mode as DeviceVerifyMode) : null;
}

/** `Door/param`: only the four fields — the passwords next to them are never touched. */
export function readDoorParam(xml: XmlElement): Omit<ReadValues['door'], 'lock'> {
  const int = (name: string) => {
    const text = xml.childText(name)?.trim();
    return text !== undefined && /^\d+$/.test(text) ? Number(text) : null;
  };
  const contact = (field: DoorContactField, name: string) => doorContactFromIsapi(field, xml.childText(name)?.trim() ?? '');
  return {
    openDuration: int('openDuration'),
    alarmTimeout: int('magneticAlarmTimeout'),
    doorSensor: contact('doorSensor', 'magneticType'),
    exitButton: contact('exitButton', 'openButtonType'),
  };
}

/** `Configuration/lockType`: `{"LockType": {"status": "alwaysClose"}}`. */
export function readLockType(body: unknown): DoorContactType | null {
  const lock = isRecord(body) && isRecord(body.LockType) ? body.LockType : {};
  return typeof lock.status === 'string' ? doorContactFromIsapi('lock', lock.status) : null;
}

/** `FaceCompareCond.maxDistance`: `2` is not ours — it reads as `null`. */
export function readFaceCompare(xml: XmlElement): DeviceFaceDistance | null {
  const distance = xml.childText('maxDistance')?.trim();
  return distance !== undefined && (DEVICE_FACE_DISTANCES as readonly string[]).includes(distance) ? (distance as DeviceFaceDistance) : null;
}

export function readLanguage(xml: XmlElement): DeviceLanguage | null {
  const language = xml.childText('language')?.trim();
  return language !== undefined && (DEVICE_LANGUAGES as readonly string[]).includes(language) ? (language as DeviceLanguage) : null;
}

/**
 * - `update`      — the body to PUT; `null` — the managed fields already match;
 * - `unsupported` — managed fields the terminal's object does not have: not
 *                   written, the rest of the object still is.
 */
export type ResourcePlan = { update: string | null; unsupported: string[] };

/** JSON: a field is ours to set only if the terminal has it, with a value of the same type. */
export function planJsonResource(
  body: unknown,
  root: string | null,
  fields: Readonly<Record<string, FieldValue>>,
  optionalFields: Readonly<Record<string, FieldValue>> = {},
): ResourcePlan {
  const current = root === null ? (isRecord(body) ? body : null) : isRecord(body) && isRecord(body[root]) ? body[root] : null;
  if (current === null) return { update: null, unsupported: Object.keys(fields) };
  const unsupported: string[] = [];
  const changes: Record<string, FieldValue> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (typeof current[field] !== typeof value) unsupported.push(field);
    else if (current[field] !== value) changes[field] = value;
  }
  for (const [field, value] of Object.entries(optionalFields)) {
    if (typeof current[field] === typeof value && current[field] !== value) changes[field] = value;
  }
  if (Object.keys(changes).length === 0) return { update: null, unsupported };
  const updated = { ...current, ...changes };
  return { update: JSON.stringify(root === null ? updated : { [root]: updated }), unsupported };
}

/**
 * JSON-массив (`RFCardCfg`): элемент — по полю `match`, меняется его поле
 * `value`; тот же тип, что у нас, иначе — не поддерживается. Пишется весь
 * массив: элементы, которыми не управляем, — как пришли.
 */
export function planJsonListResource(
  body: unknown,
  resource: Pick<Extract<SettingsResource, { format: 'jsonList' }>, 'root' | 'match' | 'value' | 'fields' | 'optionalFields'>,
): ResourcePlan {
  const { root, match, value, fields, optionalFields = {} } = resource;
  const list = isRecord(body) && Array.isArray(body[root]) ? (body[root] as unknown[]).filter(isRecord) : null;
  if (list === null) return { update: null, unsupported: Object.keys(fields) };
  const unsupported: string[] = [];
  let changed = false;
  const items = list.map((item) => ({ ...item }));
  const apply = (name: string, wanted: FieldValue, required: boolean) => {
    const item = items.find((candidate) => candidate[match] === name);
    if (item === undefined || typeof item[value] !== typeof wanted) {
      if (required) unsupported.push(name);
      return;
    }
    if (item[value] !== wanted) {
      item[value] = wanted;
      changed = true;
    }
  };
  for (const [name, wanted] of Object.entries(fields)) apply(name, wanted, true);
  for (const [name, wanted] of Object.entries(optionalFields)) apply(name, wanted, false);
  return { update: changed ? JSON.stringify({ [root]: items }) : null, unsupported };
}

/**
 * XML: the element must be in the terminal's object; its text is compared
 * trimmed. The tree read is changed in place and serialized whole — unknown
 * elements and the secrets go back as they came (xml.ts keeps them). A field
 * may be nested: `ecoMode/eco`.
 */
export function planXmlResource(
  current: XmlElement,
  fields: Readonly<Record<string, string>>,
  optionalFields: Readonly<Record<string, string>> = {},
): ResourcePlan {
  const unsupported: string[] = [];
  let changed = false;
  for (const [field, value] of Object.entries(fields)) {
    const element = xmlAt(current, field);
    if (element === undefined) unsupported.push(field);
    else if (element.text.trim() !== value) {
      element.setText(value);
      changed = true;
    }
  }
  // Written where the terminal has them, otherwise left out silently.
  for (const [field, value] of Object.entries(optionalFields)) {
    const element = xmlAt(current, field);
    if (element !== undefined && element.text.trim() !== value) {
      element.setText(value);
      changed = true;
    }
  }
  return { update: changed ? serializeXml(current) : null, unsupported };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
