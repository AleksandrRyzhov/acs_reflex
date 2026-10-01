import {
  DEVICE_LANGUAGES,
  DEVICE_VERIFY_MODES,
  DOOR_CONTACT_TYPES,
  formatErrorMessage,
  type DeviceSettingsSupport,
  type ErrorCode,
  type SaveDeviceSettingsDto,
  type SettingRange,
} from '@reflex/shared';
import type { DeviceSettingsCapabilities, StoredDeviceSettings } from './device-settings.repository';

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
  // In the shared lists' order, not the table's.
  return {
    showName: capabilities.supportsShowName === true,
    verifyModes: DEVICE_VERIFY_MODES.filter((mode) => verifyModes.has(mode)),
    languages: DEVICE_LANGUAGES.filter((language) => languages.has(language)),
    door: {
      openDuration: range(capabilities.doorOpenDurationMin, capabilities.doorOpenDurationMax),
      alarmTimeout: range(capabilities.doorAlarmTimeoutMin, capabilities.doorAlarmTimeoutMax),
      doorSensor: DOOR_CONTACT_TYPES.filter((type) => doorSensor.has(type)),
      exitButton: DOOR_CONTACT_TYPES.filter((type) => exitButton.has(type)),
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
 * Only fields that CHANGE are checked: a value saved earlier that a new
 * firmware no longer offers must not block saving the other fields — the
 * runtime reports it as «не поддерживается» on the device. `null` — not
 * managed — is always allowed.
 *
 * A device that never connected accepts no managed value: what its terminal
 * offers is unknown, and a guess would only fail later on the terminal.
 *
 * One error code for the response (the first violation's); every field gets
 * its own message in `fieldErrors`.
 */
export function settingsViolation(
  dto: SaveDeviceSettingsDto,
  stored: StoredDeviceSettings,
  support: DeviceSettingsSupport | null,
  device: { id: string; name: string },
): SettingsViolation | null {
  const found: Array<{ path: string; code: ErrorCode; params: Record<string, string | number> }> = [];
  const notSupported = (path: string) => found.push({ path, code: 'device.settingNotSupported', params: { name: device.name, deviceId: device.id } });

  const offered = <T>(path: string, wanted: T | null, before: unknown, allowed: (value: T) => boolean) => {
    if (wanted === null || wanted === before) return;
    if (support === null || !allowed(wanted)) notSupported(path);
  };
  const ranged = (path: string, wanted: number | null, before: number | null, limits: (s: DeviceSettingsSupport) => SettingRange | null) => {
    if (wanted === null || wanted === before) return;
    const bounds = support === null ? null : limits(support);
    if (bounds === null) notSupported(path);
    else if (wanted < bounds.min || wanted > bounds.max) {
      found.push({ path, code: 'device.settingOutOfRange', params: { min: bounds.min, max: bounds.max } });
    }
  };

  offered('showName', dto.showName, stored.showName, () => support?.showName === true);
  offered('verifyMode', dto.verifyMode, stored.verifyMode, (mode) => support?.verifyModes.includes(mode) === true);
  offered('language', dto.language, stored.language, (language) => support?.languages.includes(language) === true);
  ranged('door.openDuration', dto.door.openDuration, stored.door.openDuration, (s) => s.door.openDuration);
  ranged('door.alarmTimeout', dto.door.alarmTimeout, stored.door.alarmTimeout, (s) => s.door.alarmTimeout);
  offered('door.doorSensor', dto.door.doorSensor, stored.door.doorSensor, (type) => support?.door.doorSensor.includes(type) === true);
  offered('door.exitButton', dto.door.exitButton, stored.door.exitButton, (type) => support?.door.exitButton.includes(type) === true);

  const first = found[0];
  if (first === undefined) return null;
  const fieldErrors: Record<string, string> = {};
  for (const violation of found) fieldErrors[violation.path] = formatErrorMessage(violation.code, violation.params);
  return { code: first.code, params: first.params, fieldErrors };
}

/** The saved settings equal the stored ones: no write, no journal entry. */
export function sameSettings(dto: SaveDeviceSettingsDto, stored: StoredDeviceSettings): boolean {
  return (
    dto.showName === stored.showName &&
    dto.verifyMode === stored.verifyMode &&
    dto.language === stored.language &&
    dto.door.openDuration === stored.door.openDuration &&
    dto.door.alarmTimeout === stored.door.alarmTimeout &&
    dto.door.doorSensor === stored.door.doorSensor &&
    dto.door.exitButton === stored.door.exitButton
  );
}
