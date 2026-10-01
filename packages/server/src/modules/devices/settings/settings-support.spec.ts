import { describe, expect, it } from 'bun:test';
import type { DeviceSettingsSupport, SaveDeviceSettingsDto } from '@reflex/shared';
import type { StoredDeviceSettings } from './device-settings.repository';
import { sameSettings, settingsViolation } from './settings-support';

const DEVICE = { id: 'd1', name: 'Проходная' };

const NOTHING: SaveDeviceSettingsDto = {
  showName: null,
  verifyMode: null,
  language: null,
  door: { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null },
};
const STORED_NOTHING: StoredDeviceSettings = NOTHING;

/** F-KD-3323PMC by its capabilities (step 85 samples). */
const SUPPORT: DeviceSettingsSupport = {
  showName: true,
  verifyModes: ['face', 'card', 'cardOrFace', 'cardOrfaceOrPw'],
  languages: ['Russian', 'English'],
  door: {
    openDuration: { min: 1, max: 255 },
    alarmTimeout: { min: 0, max: 255 },
    doorSensor: ['normallyClosed', 'normallyOpen'],
    exitButton: ['normallyClosed'],
  },
};

describe('settingsViolation', () => {
  it('«не управляем» разрешено всегда — даже у не подключавшегося', () => {
    expect(settingsViolation(NOTHING, STORED_NOTHING, null, DEVICE)).toBeNull();
  });

  it('поддерживаемые значения в пределах — без ошибок', () => {
    const dto: SaveDeviceSettingsDto = {
      showName: false,
      verifyMode: 'cardOrFace',
      language: 'Russian',
      door: { openDuration: 255, alarmTimeout: 0, doorSensor: 'normallyOpen', exitButton: 'normallyClosed' },
    };
    expect(settingsViolation(dto, STORED_NOTHING, SUPPORT, DEVICE)).toBeNull();
  });

  it('не подключавшееся устройство не принимает управляемых значений', () => {
    const violation = settingsViolation({ ...NOTHING, showName: true }, STORED_NOTHING, null, DEVICE);
    expect(violation?.code).toBe('device.settingNotSupported');
    expect(Object.keys(violation!.fieldErrors)).toEqual(['showName']);
  });

  it('значение, которого терминал не объявил, и число вне пределов — по полю на каждое', () => {
    const dto: SaveDeviceSettingsDto = {
      ...NOTHING,
      verifyMode: 'faceAndPw',
      door: { openDuration: 256, alarmTimeout: null, doorSensor: null, exitButton: 'normallyOpen' },
    };
    const violation = settingsViolation(dto, STORED_NOTHING, SUPPORT, DEVICE);
    expect(violation?.code).toBe('device.settingNotSupported');
    expect(violation?.params).toEqual({ name: 'Проходная', deviceId: 'd1' });
    expect(violation?.fieldErrors).toEqual({
      verifyMode: 'Устройство «Проходная» не поддерживает это значение настройки',
      'door.openDuration': 'Допустимо от 1 до 255',
      'door.exitButton': 'Устройство «Проходная» не поддерживает это значение настройки',
    });
  });

  it('пределов терминал не сообщил — число не принимается', () => {
    const support: DeviceSettingsSupport = { ...SUPPORT, door: { ...SUPPORT.door, alarmTimeout: null } };
    const violation = settingsViolation({ ...NOTHING, door: { ...NOTHING.door, alarmTimeout: 10 } }, STORED_NOTHING, support, DEVICE);
    expect(Object.keys(violation!.fieldErrors)).toEqual(['door.alarmTimeout']);
  });

  it('сохранённое ранее значение, которого прошивка больше не объявляет, не мешает менять остальное', () => {
    const stored: StoredDeviceSettings = { ...STORED_NOTHING, verifyMode: 'faceAndPw' };
    const dto: SaveDeviceSettingsDto = { ...NOTHING, verifyMode: 'faceAndPw', showName: true };
    expect(settingsViolation(dto, stored, SUPPORT, DEVICE)).toBeNull();
  });
});

describe('sameSettings', () => {
  it('повтор того же — без записи', () => {
    expect(sameSettings(NOTHING, STORED_NOTHING)).toBe(true);
    expect(sameSettings({ ...NOTHING, door: { ...NOTHING.door, openDuration: 3 } }, STORED_NOTHING)).toBe(false);
  });
});
