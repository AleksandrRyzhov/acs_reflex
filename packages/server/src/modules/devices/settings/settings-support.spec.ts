import { describe, expect, it } from 'bun:test';
import type { DeviceSettingsSupport } from '@reflex/shared';
import type { StoredDeviceSettings, TerminalSettingsDto } from './device-settings.repository';
import { emptyRecognition, type RecognitionValues } from './recognition-settings';
import { sameSettings, settingsViolation } from './settings-support';

const DEVICE = { id: 'd1', name: 'Проходная' };

const NOTHING: TerminalSettingsDto = {
  showName: null,
  verifyMode: null,
  language: null,
  faceDistance: null,
  door: { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null, lock: null },
  ...emptyRecognition(),
};
const STORED_NOTHING: StoredDeviceSettings = NOTHING;

const ALL: TerminalSettingsDto = {
  showName: false,
  verifyMode: 'cardOrFace',
  language: 'Russian',
  faceDistance: '1',
  door: { openDuration: 255, alarmTimeout: 0, doorSensor: 'normallyOpen', exitButton: 'normallyClosed', lock: 'normallyClosed' },
  ...recognitionAll(),
};

/** Every recognition setting chosen, within F-KD-3323PMC's bounds (recon В19). */
function recognitionAll(): RecognitionValues {
  return {
    face: {
      antiSpoofing: true,
      antiSpoofingLevel: 'enhancive',
      pitch: 45,
      yaw: 45,
      qualityScore: 50,
      qualityThreshold1: 0,
      matchThreshold1: 92,
      matchThresholdN: 92,
      recognitionTimeout: 3,
    },
    eco: { enabled: true, changeThreshold: 4, matchThreshold1: 86, matchThresholdN: 86, maskMatchThreshold1: 86, maskMatchThresholdN: 86 },
    mask: { enabled: true, noMaskStrategy: 'tipsAndOpenDoor', matchThreshold1: 88, matchThresholdN: 88 },
  };
}

const PERCENT = { min: 0, max: 100 };

/** F-KD-3323PMC by its capabilities (step 85 samples). */
const SUPPORT: DeviceSettingsSupport = {
  showName: true,
  verifyModes: ['face', 'card', 'cardOrFace', 'cardOrfaceOrPw'],
  languages: ['Russian', 'English'],
  faceDistances: ['auto', '0.5', '1', '1.5'],
  door: {
    openDuration: { min: 1, max: 255 },
    alarmTimeout: { min: 0, max: 255 },
    doorSensor: ['normallyClosed', 'normallyOpen'],
    exitButton: ['normallyClosed'],
    lock: ['normallyClosed', 'normallyOpen'],
  },
  recognition: {
    flags: { 'face.antiSpoofing': true, 'eco.enabled': true, 'mask.enabled': true },
    ranges: {
      'face.pitch': { min: 0, max: 90 },
      'face.yaw': { min: 0, max: 90 },
      'face.qualityScore': { min: 0, max: 50 },
      'face.qualityThreshold1': PERCENT,
      'face.matchThreshold1': PERCENT,
      'face.matchThresholdN': PERCENT,
      'face.recognitionTimeout': { min: 1, max: 20 },
      'eco.changeThreshold': { min: 0, max: 8 },
      'eco.matchThreshold1': PERCENT,
      'eco.matchThresholdN': PERCENT,
      'eco.maskMatchThreshold1': PERCENT,
      'eco.maskMatchThresholdN': PERCENT,
      'mask.matchThreshold1': PERCENT,
      'mask.matchThresholdN': PERCENT,
    },
    options: {
      'face.antiSpoofingLevel': ['general', 'enhancive', 'professional'],
      'mask.noMaskStrategy': ['noTipsAndOpenDoor', 'tipsAndOpenDoor'],
    },
  },
};

/** A terminal that offers none of our settings. */
const NO_SUPPORT: DeviceSettingsSupport = {
  showName: false,
  verifyModes: [],
  languages: [],
  faceDistances: [],
  door: { openDuration: null, alarmTimeout: null, doorSensor: [], exitButton: [], lock: [] },
  recognition: {
    flags: { 'face.antiSpoofing': false, 'eco.enabled': false, 'mask.enabled': false },
    ranges: Object.fromEntries(Object.keys(SUPPORT.recognition.ranges).map((path) => [path, null])) as DeviceSettingsSupport['recognition']['ranges'],
    options: { 'face.antiSpoofingLevel': [], 'mask.noMaskStrategy': [] },
  },
};

describe('settingsViolation', () => {
  it('поддерживаемые значения в пределах — без ошибок', () => {
    expect(settingsViolation(ALL, STORED_NOTHING, SUPPORT, DEVICE)).toBeNull();
  });

  it('пустое поле, которое терминал поддерживает, — «Укажите значение»: «как на устройстве» нет', () => {
    const violation = settingsViolation({ ...ALL, language: null, door: { ...ALL.door, alarmTimeout: null } }, STORED_NOTHING, SUPPORT, DEVICE);
    expect(violation?.code).toBe('device.settingRequired');
    expect(violation?.fieldErrors).toEqual({ language: 'Укажите значение', 'door.alarmTimeout': 'Укажите значение' });
  });

  it('пустое поле, которого у терминала нет, — разрешено: записывать некуда', () => {
    expect(settingsViolation(NOTHING, STORED_NOTHING, NO_SUPPORT, DEVICE)).toBeNull();
  });

  it('не подключавшееся устройство не принимает значений', () => {
    const violation = settingsViolation({ ...NOTHING, showName: true }, STORED_NOTHING, null, DEVICE);
    expect(violation?.code).toBe('device.settingNotSupported');
    expect(Object.keys(violation!.fieldErrors)).toEqual(['showName']);
  });

  it('значение, которого терминал не объявил, и число вне пределов — по полю на каждое', () => {
    const dto: TerminalSettingsDto = {
      ...ALL,
      verifyMode: 'faceAndPw',
      door: { ...ALL.door, openDuration: 256, exitButton: 'normallyOpen' },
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
    const violation = settingsViolation({ ...ALL, door: { ...ALL.door, alarmTimeout: 10 } }, STORED_NOTHING, support, DEVICE);
    expect(Object.keys(violation!.fieldErrors)).toEqual(['door.alarmTimeout']);
  });

  it('сохранённое ранее значение, которого прошивка больше не объявляет, не мешает менять остальное', () => {
    const stored: StoredDeviceSettings = { ...ALL, verifyMode: 'faceAndPw' };
    const dto: TerminalSettingsDto = { ...ALL, verifyMode: 'faceAndPw', showName: true };
    expect(settingsViolation(dto, stored, SUPPORT, DEVICE)).toBeNull();
  });
});

describe('settingsViolation — распознавание, эко-режим, маска', () => {
  it('порог вне пределов терминала, вариант, которого он не объявил, и пустой переключатель — по полю', () => {
    const dto: TerminalSettingsDto = {
      ...ALL,
      face: { ...ALL.face, pitch: 91, antiSpoofing: null },
      eco: { ...ALL.eco, changeThreshold: 9 },
      mask: { ...ALL.mask, noMaskStrategy: 'tipsAndNotOpenDoor' },
    };
    const violation = settingsViolation(dto, STORED_NOTHING, SUPPORT, DEVICE);
    expect(violation?.fieldErrors).toEqual({
      'face.antiSpoofing': 'Укажите значение',
      'face.pitch': 'Допустимо от 0 до 90',
      'eco.changeThreshold': 'Допустимо от 0 до 8',
      'mask.noMaskStrategy': 'Устройство «Проходная» не поддерживает это значение настройки',
    });
  });

  it('у терминала нет эко-режима — включить нельзя, пусто — можно', () => {
    const support: DeviceSettingsSupport = {
      ...SUPPORT,
      recognition: { ...SUPPORT.recognition, flags: { ...SUPPORT.recognition.flags, 'eco.enabled': false } },
    };
    const off = { ...ALL, eco: { ...ALL.eco, enabled: null } };
    expect(settingsViolation(off, STORED_NOTHING, support, DEVICE)).toBeNull();
    const on = settingsViolation(ALL, STORED_NOTHING, support, DEVICE);
    expect(Object.keys(on!.fieldErrors)).toEqual(['eco.enabled']);
  });
});

describe('sameSettings', () => {
  it('повтор того же — без записи', () => {
    expect(sameSettings(ALL, ALL)).toBe(true);
    expect(sameSettings({ ...ALL, door: { ...ALL.door, openDuration: 3 } }, ALL)).toBe(false);
    expect(sameSettings({ ...ALL, eco: { ...ALL.eco, matchThresholdN: 85 } }, ALL)).toBe(false);
  });
});
