import { Injectable } from '@nestjs/common';
import { RECOGNITION_PATHS, type RecognitionPath, type SaveDeviceSettingsDto } from '@reflex/shared';
import type {
  DeviceCapabilities,
  DeviceCapabilityOption,
  DeviceCapabilityRange,
  DeviceSettings,
} from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';
import { emptyRecognition, recognitionGet, recognitionSet, type RecognitionValues } from './recognition-settings';

/** The settings rows' part of the save; passage photos live in the device row (step 102). */
export type TerminalSettingsDto = Omit<SaveDeviceSettingsDto, 'passagePhotos'>;

/** The one door of the settings API (F-KD-3323PMC has `doorNo` 1…1, ADR-0011). */
export const SETTINGS_DOOR_NO = 1;

/** `null` — not known yet: never read from the terminal, or the terminal does not have it. */
export type StoredDeviceSettings = {
  showName: boolean | null;
  verifyMode: string | null;
  language: string | null;
  faceDistance: string | null;
  door: {
    openDuration: number | null;
    alarmTimeout: number | null;
    doorSensor: string | null;
    exitButton: string | null;
    lock: string | null;
  };
} & RecognitionValues;

export type DeviceSettingsCapabilities = DeviceCapabilities & {
  options: DeviceCapabilityOption[];
  ranges: DeviceCapabilityRange[];
};

type RecognitionColumn = Exclude<
  keyof DeviceSettings,
  'deviceId' | 'showName' | 'verifyMode' | 'language' | 'faceDistance' | 'updatedAt'
>;

/** Recognition settings in `device_settings`: one column per path. CHECKs keep the text ones to the shared lists. */
const RECOGNITION_COLUMNS: Readonly<Record<RecognitionPath, RecognitionColumn>> = {
  'face.antiSpoofing': 'faceAntiSpoofing',
  'face.antiSpoofingLevel': 'faceAntiSpoofingLevel',
  'face.pitch': 'facePitch',
  'face.yaw': 'faceYaw',
  'face.qualityScore': 'faceQualityScore',
  'face.qualityThreshold1': 'faceQualityThreshold1',
  'face.matchThreshold1': 'faceMatchThreshold1',
  'face.matchThresholdN': 'faceMatchThresholdN',
  'face.recognitionTimeout': 'faceRecognitionTimeout',
  'eco.enabled': 'ecoEnabled',
  'eco.changeThreshold': 'ecoChangeThreshold',
  'eco.matchThreshold1': 'ecoMatchThreshold1',
  'eco.matchThresholdN': 'ecoMatchThresholdN',
  'eco.maskMatchThreshold1': 'ecoMaskMatchThreshold1',
  'eco.maskMatchThresholdN': 'ecoMaskMatchThresholdN',
  'mask.enabled': 'maskEnabled',
  'mask.noMaskStrategy': 'maskNoMaskStrategy',
  'mask.matchThreshold1': 'maskMatchThreshold1',
  'mask.matchThresholdN': 'maskMatchThresholdN',
};

/** The recognition settings of a `device_settings` row; no row — every field `null`. */
export function recognitionOfRow(row: DeviceSettings | null): RecognitionValues {
  const values = emptyRecognition();
  if (row === null) return values;
  for (const path of RECOGNITION_PATHS) recognitionSet(values, path, row[RECOGNITION_COLUMNS[path]]);
  return values;
}

function recognitionColumns(values: RecognitionValues): Pick<DeviceSettings, RecognitionColumn> {
  const columns: Partial<Record<RecognitionColumn, boolean | number | string | null>> = {};
  for (const path of RECOGNITION_PATHS) columns[RECOGNITION_COLUMNS[path]] = recognitionGet(values, path);
  // Each path's value has its column's type: the table above pairs them, the shared schema types them.
  return columns as Pick<DeviceSettings, RecognitionColumn>;
}

/** `device_settings`, `device_door_settings` and what the terminal offers for them (step 121). */
@Injectable()
export class DeviceSettingsRepository {
  /** No rows — never saved nor read: every field `null`. */
  async findSettings(db: PrismaLike, deviceId: string): Promise<StoredDeviceSettings> {
    const [settings, door] = await Promise.all([
      db.deviceSettings.findUnique({ where: { deviceId } }),
      db.deviceDoorSettings.findUnique({ where: { deviceId_doorNo: { deviceId, doorNo: SETTINGS_DOOR_NO } } }),
    ]);
    return {
      showName: settings?.showName ?? null,
      verifyMode: settings?.verifyMode ?? null,
      language: settings?.language ?? null,
      faceDistance: settings?.faceDistance ?? null,
      door: {
        openDuration: door?.openDuration ?? null,
        alarmTimeout: door?.alarmTimeout ?? null,
        doorSensor: door?.doorSensor ?? null,
        exitButton: door?.exitButton ?? null,
        lock: door?.lockContact ?? null,
      },
      ...recognitionOfRow(settings),
    };
  }

  /** The capabilities of the last connect with the settings' options and ranges; `null` — never connected. */
  async findCapabilities(db: PrismaLike, deviceId: string): Promise<DeviceSettingsCapabilities | null> {
    return db.deviceCapabilities.findUnique({ where: { deviceId }, include: { options: true, ranges: true } });
  }

  /** Both rows as given — the whole settings, as the PUT replaces them. */
  async saveSettings(db: PrismaLike, deviceId: string, dto: TerminalSettingsDto): Promise<void> {
    const settings = {
      showName: dto.showName,
      verifyMode: dto.verifyMode,
      language: dto.language,
      faceDistance: dto.faceDistance,
      ...recognitionColumns(dto),
    };
    const { lock, ...doorColumns } = dto.door;
    const door = { ...doorColumns, lockContact: lock };
    await db.deviceSettings.upsert({ where: { deviceId }, create: { deviceId, ...settings }, update: settings });
    await db.deviceDoorSettings.upsert({
      where: { deviceId_doorNo: { deviceId, doorNo: SETTINGS_DOOR_NO } },
      create: { deviceId, doorNo: SETTINGS_DOOR_NO, ...door },
      update: door,
    });
  }
}
