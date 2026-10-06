/**
 * Face recognition, eco mode and mask settings (off-plan, customer's request;
 * recon В19): where each of ours sits on the terminal, what the terminal
 * offers for it, how it is read and written. Twenty fields over five ISAPI
 * objects — one table instead of a hand-written line per field in every place.
 *
 * Written like the rest of the settings (terminal-settings.ts): read the
 * object, compare our fields, write the whole object back when they differ.
 * The objects are shared with other settings — `AcsCfg` (show name, passage
 * photos), `CardReaderCfg/1` (verify mode), `FaceCompareCond` (distance) —
 * so their fields join those resources, not resources of their own.
 *
 * Pure: the runtime (DeviceTerminalSettings) and the capabilities reader do the requests.
 */
import {
  RECOGNITION_FLAGS,
  RECOGNITION_OPTIONS,
  RECOGNITION_PATHS,
  RECOGNITION_RANGES,
  emptyRecognitionSettings,
  recognitionValue,
  type EcoSettingsDto,
  type FaceSettingsDto,
  type MaskSettingsDto,
  type RecognitionFlag,
  type RecognitionOption,
  type RecognitionPath,
  type RecognitionRange,
} from '@reflex/shared';
import type { XmlElement } from '../isapi/xml';

/** The values of the three groups, as the save carries them. */
export type RecognitionValues = { face: FaceSettingsDto; eco: EcoSettingsDto; mask: MaskSettingsDto };

type Value = boolean | number | string;

export type RecognitionResource = 'cardReader' | 'acsCfg' | 'maskDetection' | 'faceCompare' | 'identityTerminal';

/** JSON objects carry booleans and numbers as such; XML ones carry text. */
const XML_RESOURCES: ReadonlySet<RecognitionResource> = new Set(['faceCompare', 'identityTerminal']);

/**
 * Where each setting sits. An XML field may be nested (`ecoMode/eco`). The
 * misspelt `faceRecogizeTimeOut` is the terminal's own.
 */
export const RECOGNITION_ISAPI: Readonly<Record<RecognitionPath, { resource: RecognitionResource; field: string }>> = {
  'face.antiSpoofing': { resource: 'cardReader', field: 'livingBodyDetect' },
  'face.antiSpoofingLevel': { resource: 'cardReader', field: 'liveDetLevelSet' },
  'face.pitch': { resource: 'faceCompare', field: 'pitch' },
  'face.yaw': { resource: 'faceCompare', field: 'yaw' },
  'face.qualityScore': { resource: 'faceCompare', field: 'faceScore' },
  'face.qualityThreshold1': { resource: 'faceCompare', field: 'faceScoreThreshold1' },
  'face.matchThreshold1': { resource: 'cardReader', field: 'faceMatchThreshold1' },
  'face.matchThresholdN': { resource: 'cardReader', field: 'faceMatchThresholdN' },
  'face.recognitionTimeout': { resource: 'cardReader', field: 'faceRecogizeTimeOut' },
  'eco.enabled': { resource: 'identityTerminal', field: 'ecoMode/eco' },
  'eco.changeThreshold': { resource: 'identityTerminal', field: 'ecoMode/changeThreshold' },
  'eco.matchThreshold1': { resource: 'identityTerminal', field: 'ecoMode/faceMatchThreshold1' },
  'eco.matchThresholdN': { resource: 'identityTerminal', field: 'ecoMode/faceMatchThresholdN' },
  'eco.maskMatchThreshold1': { resource: 'identityTerminal', field: 'ecoMode/maskFaceMatchThreshold1' },
  'eco.maskMatchThresholdN': { resource: 'identityTerminal', field: 'ecoMode/maskFaceMatchThresholdN' },
  'mask.enabled': { resource: 'maskDetection', field: 'enable' },
  'mask.noMaskStrategy': { resource: 'maskDetection', field: 'noMaskStrategy' },
  'mask.matchThreshold1': { resource: 'cardReader', field: 'maskFaceMatchThreshold1' },
  'mask.matchThresholdN': { resource: 'cardReader', field: 'maskFaceMatchThresholdN' },
};

/** A switch in XML is `enable` / `disable` (`IdentityTerminal.ecoMode.eco`). */
const XML_FLAG = { on: 'enable', off: 'disable' } as const;

const isFlag = (path: RecognitionPath): path is RecognitionFlag => (RECOGNITION_FLAGS as readonly string[]).includes(path);
const isRange = (path: RecognitionPath): path is RecognitionRange => (RECOGNITION_RANGES as readonly string[]).includes(path);

export const emptyRecognition = (): RecognitionValues => emptyRecognitionSettings();

export const recognitionGet = (values: RecognitionValues, path: RecognitionPath): Value | null => recognitionValue(values, path);

export function recognitionSet(values: RecognitionValues, path: RecognitionPath, value: Value | null): void {
  const [group, field] = split(path);
  (values[group] as Record<string, Value | null>)[field] = value;
}

function split(path: RecognitionPath): [keyof RecognitionValues, string] {
  return path.split('.') as [keyof RecognitionValues, string];
}

/**
 * The managed fields per terminal object, in the terminal's spelling.
 * `null` — not managed, nothing goes into the object for it.
 */
export function recognitionFields(values: RecognitionValues): {
  json: Record<'cardReader' | 'acsCfg' | 'maskDetection', Record<string, Value>>;
  xml: Record<'faceCompare' | 'identityTerminal', Record<string, string>>;
} {
  const json = { cardReader: {}, acsCfg: {}, maskDetection: {} } as Record<'cardReader' | 'acsCfg' | 'maskDetection', Record<string, Value>>;
  const xml = { faceCompare: {}, identityTerminal: {} } as Record<'faceCompare' | 'identityTerminal', Record<string, string>>;
  for (const path of RECOGNITION_PATHS) {
    const value = recognitionGet(values, path);
    if (value === null) continue;
    const { resource, field } = RECOGNITION_ISAPI[path];
    if (resource === 'faceCompare' || resource === 'identityTerminal') {
      xml[resource][field] = typeof value === 'boolean' ? (value ? XML_FLAG.on : XML_FLAG.off) : String(value);
    } else {
      json[resource][field] = value;
    }
  }
  return { json, xml };
}

/** The objects as the terminal gave them; `null` — it does not have the object. */
export type RecognitionBodies = {
  cardReader: unknown;
  acsCfg: unknown;
  maskDetection: unknown;
  faceCompare: XmlElement | null;
  identityTerminal: XmlElement | null;
};

const JSON_ROOTS = { cardReader: 'CardReaderCfg', acsCfg: 'AcsCfg', maskDetection: 'MaskDetection' } as const;

/** The values in our names; a field missing, of another type or not in our lists reads as `null`. */
export function readRecognition(bodies: RecognitionBodies): RecognitionValues {
  const values = emptyRecognition();
  for (const path of RECOGNITION_PATHS) {
    const { resource, field } = RECOGNITION_ISAPI[path];
    let raw: unknown;
    if (XML_RESOURCES.has(resource)) {
      const text = xmlAt(bodies[resource as 'faceCompare' | 'identityTerminal'], field)?.text.trim();
      if (text === undefined) continue;
      if (isFlag(path)) raw = text === XML_FLAG.on ? true : text === XML_FLAG.off ? false : undefined;
      else if (isRange(path)) raw = /^\d+$/.test(text) ? Number(text) : undefined;
      else raw = text;
    } else {
      const root = JSON_ROOTS[resource as keyof typeof JSON_ROOTS];
      const body = bodies[resource as keyof typeof JSON_ROOTS];
      raw = isRecord(body) && isRecord(body[root]) ? body[root][field] : undefined;
    }
    recognitionSet(values, path, accepted(path, raw));
  }
  return values;
}

function accepted(path: RecognitionPath, raw: unknown): Value | null {
  if (isFlag(path)) return typeof raw === 'boolean' ? raw : null;
  if (isRange(path)) return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
  const options = RECOGNITION_OPTIONS[path as RecognitionOption] as readonly string[];
  return typeof raw === 'string' && options.includes(raw) ? raw : null;
}

/** The capabilities objects; `null` — the terminal does not have them. */
export type RecognitionCapabilitySources = {
  /** `CardReaderCfg/capabilities` (JSON). */
  cardReader: unknown;
  /** `AcsCfg/capabilities` (JSON). */
  acsCfg: unknown;
  /** `maskDetection/capabilities` (JSON, root `MaskDetectionCap`). */
  maskDetection: unknown;
  /** `FaceCompareCond/capabilities` (XML). */
  faceCompare: XmlElement | null;
  /** `IdentityTerminal/capabilities` (XML). */
  identityTerminal: XmlElement | null;
};

const CAPABILITY_ROOTS = { cardReader: 'CardReaderCfg', acsCfg: 'AcsCfg', maskDetection: 'MaskDetectionCap' } as const;

export type RecognitionCapabilityOption =
  | { setting: RecognitionFlag; value: 'true' | 'false' }
  | { setting: RecognitionOption; value: string };

export type RecognitionCapabilityRange = { setting: RecognitionRange; minValue: number; maxValue: number };

/**
 * What the terminal offers: a switch — when its field is in the capabilities
 * (both values, the terminal gives `"true,false"`, `[true, false]` or
 * `enable,disable`); a number — its `min`/`max`; a choice — ours of its list.
 */
export function recognitionCapabilities(sources: RecognitionCapabilitySources): {
  options: RecognitionCapabilityOption[];
  ranges: RecognitionCapabilityRange[];
} {
  const options: RecognitionCapabilityOption[] = [];
  const ranges: RecognitionCapabilityRange[] = [];
  for (const path of RECOGNITION_PATHS) {
    const { resource, field } = RECOGNITION_ISAPI[path];
    let offered: string[] | undefined;
    let range: { min: number; max: number } | null = null;
    if (XML_RESOURCES.has(resource)) {
      const element = xmlAt(sources[resource as 'faceCompare' | 'identityTerminal'], field);
      if (element === undefined) continue;
      offered = element.attribute('opt')?.split(',').map((option) => option.trim());
      range = intRange(element.attribute('min'), element.attribute('max'));
    } else {
      const source = sources[resource as keyof typeof CAPABILITY_ROOTS];
      const root = CAPABILITY_ROOTS[resource as keyof typeof CAPABILITY_ROOTS];
      const node = isRecord(source) && isRecord(source[root]) ? source[root][field] : undefined;
      if (node === undefined) continue;
      offered = optionsOf(node);
      if (isRecord(node)) range = intRange(node['@min'], node['@max']);
    }

    if (isFlag(path)) {
      options.push({ setting: path, value: 'true' }, { setting: path, value: 'false' });
    } else if (isRange(path)) {
      if (range !== null) ranges.push({ setting: path, minValue: range.min, maxValue: range.max });
    } else {
      // In the shared list's order, only ours.
      for (const value of RECOGNITION_OPTIONS[path as RecognitionOption]) {
        if (offered?.includes(value)) options.push({ setting: path as RecognitionOption, value });
      }
    }
  }
  return { options, ranges };
}

/** `{"@opt": "a,b"}`, `{"@opt": ["a", "b"]}`, a bare `"a,b"`. */
function optionsOf(node: unknown): string[] | undefined {
  const list = isRecord(node) ? node['@opt'] : node;
  if (typeof list === 'string') return list.split(',').map((option) => option.trim());
  if (Array.isArray(list)) return list.map(String);
  return undefined;
}

function intRange(min: unknown, max: unknown): { min: number; max: number } | null {
  const int = (value: unknown): number | null => {
    if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value);
    return null;
  };
  const low = int(min);
  const high = int(max);
  return low === null || high === null || low > high ? null : { min: low, max: high };
}

/** `ecoMode/eco` — a nested element. */
export function xmlAt(root: XmlElement | null | undefined, path: string): XmlElement | undefined {
  let current: XmlElement | undefined = root ?? undefined;
  for (const name of path.split('/')) current = current?.child(name);
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
