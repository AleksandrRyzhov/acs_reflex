import { Injectable } from '@nestjs/common';
import type { SaveDeviceSettingsDto } from '@reflex/shared';
import type { DeviceCapabilities, DeviceCapabilityOption } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

/** The one door of the settings API (F-KD-3323PMC has `doorNo` 1…1, ADR-0011). */
export const SETTINGS_DOOR_NO = 1;

export type StoredDeviceSettings = {
  showName: boolean | null;
  verifyMode: string | null;
  language: string | null;
  door: { openDuration: number | null; alarmTimeout: number | null; doorSensor: string | null; exitButton: string | null };
};

export type DeviceSettingsCapabilities = DeviceCapabilities & { options: DeviceCapabilityOption[] };

/** `device_settings`, `device_door_settings` and what the terminal offers for them (step 121). */
@Injectable()
export class DeviceSettingsRepository {
  /** No rows — nothing managed: every field `null`. */
  async findSettings(db: PrismaLike, deviceId: string): Promise<StoredDeviceSettings> {
    const [settings, door] = await Promise.all([
      db.deviceSettings.findUnique({ where: { deviceId } }),
      db.deviceDoorSettings.findUnique({ where: { deviceId_doorNo: { deviceId, doorNo: SETTINGS_DOOR_NO } } }),
    ]);
    return {
      showName: settings?.showName ?? null,
      verifyMode: settings?.verifyMode ?? null,
      language: settings?.language ?? null,
      door: {
        openDuration: door?.openDuration ?? null,
        alarmTimeout: door?.alarmTimeout ?? null,
        doorSensor: door?.doorSensor ?? null,
        exitButton: door?.exitButton ?? null,
      },
    };
  }

  /** The capabilities of the last connect with the settings' options; `null` — never connected. */
  async findCapabilities(db: PrismaLike, deviceId: string): Promise<DeviceSettingsCapabilities | null> {
    return db.deviceCapabilities.findUnique({ where: { deviceId }, include: { options: true } });
  }

  /** Both rows as given — the whole settings, as the PUT replaces them. */
  async saveSettings(db: PrismaLike, deviceId: string, dto: SaveDeviceSettingsDto): Promise<void> {
    const settings = { showName: dto.showName, verifyMode: dto.verifyMode, language: dto.language };
    await db.deviceSettings.upsert({ where: { deviceId }, create: { deviceId, ...settings }, update: settings });
    await db.deviceDoorSettings.upsert({
      where: { deviceId_doorNo: { deviceId, doorNo: SETTINGS_DOOR_NO } },
      create: { deviceId, doorNo: SETTINGS_DOOR_NO, ...dto.door },
      update: dto.door,
    });
  }
}
