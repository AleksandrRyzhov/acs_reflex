import {
  DEVICE_FACE_DISTANCES,
  DEVICE_LANGUAGES,
  DEVICE_VERIFY_MODES,
  DOOR_CONTACT_TYPES,
  RECOGNITION_FLAGS,
  RECOGNITION_OPTIONS,
  RECOGNITION_PATHS,
  RECOGNITION_RANGES,
  formatErrorMessage,
  type RecognitionFlag,
  type RecognitionOption,
  type RecognitionRange,
  type DeviceSettingsSupport,
  type ErrorCode,
  type SettingRange,
} from '@reflex/shared';
import type { DeviceSettingsCapabilities, StoredDeviceSettings, TerminalSettingsDto } from './device-settings.repository';
import { recognitionGet } from './recognition-settings';

/**
 * What the terminal offers of our settings (step 121): the capabilities of
 * its last connect. `null` — it never connected, nothing is known.
 */
export function settingsSupportOf(capabilities: DeviceSettingsCapabilities | null): DeviceSettingsSupport | null {
  if (capabilities === null) return null;
  const offered = (setting: string) =>
    new Set(capabilities.options.filter((option) => option.setting === setting).map((option) => option.value));
  const verifyModes = offered('verifyMode');
  const languages = offered('language');
  const doorSensor = offered('doorSensor');
  const exitButton = offered('exitButton');
  const lock = offered('lock');
  const faceDistances = offered('faceDistance');
  // In the shared lists' order, not the table's.
  return {
    showName: capabilities.supportsShowName === true,
    verifyModes: DEVICE_VERIFY_MODES.filter((mode) => verifyModes.has(mode)),
    languages: DEVICE_LANGUAGES.filter((language) => languages.has(language)),
    faceDistances: DEVICE_FACE_DISTANCES.filter((distance) => faceDistances.has(distance)),
    door: {
      openDuration: range(capabilities.doorOpenDurationMin, capabilities.doorOpenDurationMax),
      alarmTimeout: range(capabilities.doorAlarmTimeoutMin, capabilities.doorAlarmTimeoutMax),
      doorSensor: DOOR_CONTACT_TYPES.filter((type) => doorSensor.has(type)),
      exitButton: DOOR_CONTACT_TYPES.filter((type) => exitButton.has(type)),
      lock: DOOR_CONTACT_TYPES.filter((type) => lock.has(type)),
    },
    recognition: recognitionSupportOf(capabilities, offered),
  };
}

function recognitionSupportOf(
  capabilities: DeviceSettingsCapabilities,
  offered: (setting: string) => Set<string>,
): DeviceSettingsSupport['recognition'] {
  const flags = {} as Record<RecognitionFlag, boolean>;
  for (const flag of RECOGNITION_FLAGS) flags[flag] = offered(flag).size > 0;
  const ranges = {} as Record<RecognitionRange, SettingRange | null>;
  for (const setting of RECOGNITION_RANGES) {
    const found = capabilities.ranges.find((row) => row.setting === setting);
    ranges[setting] = found ? { min: found.minValue, max: found.maxValue } : null;
  }
  const choices = (setting: RecognitionOption) => RECOGNITION_OPTIONS[setting].filter((value) => offered(setting).has(value));
  return {
    flags,
    ranges,
    options: {
      'face.antiSpoofingLevel': choices('face.antiSpoofingLevel') as DeviceSettingsSupport['recognition']['options']['face.antiSpoofingLevel'],
      'mask.noMaskStrategy': choices('mask.noMaskStrategy') as DeviceSettingsSupport['recognition']['options']['mask.noMaskStrategy'],
    },
  };
}

function range(min: number | null, max: number | null): SettingRange | null {
  return min === null || max === null ? null : { min, max };
}

export type SettingsViolation = {
  code: ErrorCode;
  params: Record<string, string | number>;
  /** Dotted paths of the form, as Zod gives them (`door.openDuration`). */
  fieldErrors: Record<string, string>;
};

/**
 * Values the terminal does not offer, or numbers out of its range.
 *
 * Only fields that CHANGE are checked against the offer: a value saved
 * earlier that a new firmware no longer offers must not block saving the
 * other fields — the runtime reports it as «не поддерживается» on the device.
 *
 * `null` is allowed only where the terminal does not offer the setting at
 * all: there is nothing to write. Elsewhere it is «Укажите значение» — every
 * parameter the terminal has is the system's (no «as on the terminal»).
 *
 * A device that never connected accepts no managed value: what its terminal
 * offers is unknown, and a guess would only fail later on the terminal.
 *
 * One error code for the response (the first violation's); every field gets
 * its own message in `fieldErrors`.
 */
export function settingsViolation(
  dto: TerminalSettingsDto,
  stored: StoredDeviceSettings,
  support: DeviceSettingsSupport | null,
  device: { id: string; name: string },
): SettingsViolation | null {
  const found: Array<{ path: string; code: ErrorCode; params: Record<string, string | number> }> = [];
  const notSupported = (path: string) => found.push({ path, code: 'device.settingNotSupported', params: { name: device.name, deviceId: device.id } });

  const required = (path: string) => found.push({ path, code: 'device.settingRequired', params: {} });

  const offered = <T>(path: string, wanted: T | null, before: unknown, allowed: (value: T) => boolean, available: boolean) => {
    if (wanted === null) {
      if (available) required(path);
      return;
    }
    if (wanted === before) return;
    if (support === null || !allowed(wanted)) notSupported(path);
  };
  const ranged = (path: string, wanted: number | null, before: number | null, limits: (s: DeviceSettingsSupport) => SettingRange | null) => {
    const bounds = support === null ? null : limits(support);
    if (wanted === null) {
      if (bounds !== null) required(path);
      return;
    }
    if (wanted === before) return;
    if (bounds === null) notSupported(path);
    else if (wanted < bounds.min || wanted > bounds.max) {
      found.push({ path, code: 'device.settingOutOfRange', params: { min: bounds.min, max: bounds.max } });
    }
  };

  offered('showName', dto.showName, stored.showName, () => support?.showName === true, support?.showName === true);
  offered('verifyMode', dto.verifyMode, stored.verifyMode, (mode) => support?.verifyModes.includes(mode) === true, (support?.verifyModes.length ?? 0) > 0);
  offered('language', dto.language, stored.language, (language) => support?.languages.includes(language) === true, (support?.languages.length ?? 0) > 0);
  offered('faceDistance', dto.faceDistance, stored.faceDistance, (distance) => support?.faceDistances.includes(distance) === true, (support?.faceDistances.length ?? 0) > 0);
  ranged('door.openDuration', dto.door.openDuration, stored.door.openDuration, (s) => s.door.openDuration);
  ranged('door.alarmTimeout', dto.door.alarmTimeout, stored.door.alarmTimeout, (s) => s.door.alarmTimeout);
  offered('door.doorSensor', dto.door.doorSensor, stored.door.doorSensor, (type) => support?.door.doorSensor.includes(type) === true, (support?.door.doorSensor.length ?? 0) > 0);
  offered('door.exitButton', dto.door.exitButton, stored.door.exitButton, (type) => support?.door.exitButton.includes(type) === true, (support?.door.exitButton.length ?? 0) > 0);
  offered('door.lock', dto.door.lock, stored.door.lock, (type) => support?.door.lock.includes(type) === true, (support?.door.lock.length ?? 0) > 0);
  for (const path of RECOGNITION_PATHS) {
    const wanted = recognitionGet(dto, path);
    const before = recognitionGet(stored, path);
    if ((RECOGNITION_RANGES as readonly string[]).includes(path)) {
      ranged(path, wanted as number | null, before as number | null, (s) => s.recognition.ranges[path as RecognitionRange]);
    } else if ((RECOGNITION_FLAGS as readonly string[]).includes(path)) {
      const available = support?.recognition.flags[path as RecognitionFlag] === true;
      offered(path, wanted, before, () => available, available);
    } else {
      const choices: readonly unknown[] = support?.recognition.options[path as RecognitionOption] ?? [];
      offered(path, wanted, before, (value) => choices.includes(value), choices.length > 0);
    }
  }

  const first = found[0];
  if (first === undefined) return null;
  const fieldErrors: Record<string, string> = {};
  for (const violation of found) fieldErrors[violation.path] = formatErrorMessage(violation.code, violation.params);
  return { code: first.code, params: first.params, fieldErrors };
}

/** The saved settings equal the stored ones: no write, no journal entry. */
export function sameSettings(dto: TerminalSettingsDto, stored: StoredDeviceSettings): boolean {
  return (
    dto.showName === stored.showName &&
    dto.verifyMode === stored.verifyMode &&
    dto.language === stored.language &&
    dto.faceDistance === stored.faceDistance &&
    dto.door.openDuration === stored.door.openDuration &&
    dto.door.alarmTimeout === stored.door.alarmTimeout &&
    dto.door.doorSensor === stored.door.doorSensor &&
    dto.door.exitButton === stored.door.exitButton &&
    dto.door.lock === stored.door.lock &&
    RECOGNITION_PATHS.every((path) => recognitionGet(dto, path) === recognitionGet(stored, path))
  );
}
