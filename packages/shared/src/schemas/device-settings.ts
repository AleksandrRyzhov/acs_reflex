import { z } from 'zod';

/**
 * Параметры двери и терминала (шаг 121, stage2-devices.md, «Настройки»).
 *
 * Каждое поле nullable: `null` — «не управляем, оставить как на устройстве».
 * Не-`null` сервер держит на терминале: читает объект, сравнивает свои поля и
 * пишет объект целиком, только если они разошлись (при сохранении, подключении
 * и раз в час). Кадры проходов — отдельный переключатель шага 102
 * (`PUT /devices/:id/passage-photos`).
 */

/**
 * Режимы идентификации — `CardReaderCfg.defaultVerifyMode` (ISAPI). Терминал
 * знает около 80 сочетаний (с отпечатком, радужкой, вен ладони); здесь — те,
 * что имеют смысл для терминала «лицо + карта + пин». Из них оператору
 * доступны только объявленные терминалом (capabilities).
 */
export const DEVICE_VERIFY_MODES = [
  'face',
  'card',
  'Pw',
  'cardOrFace',
  'cardOrPw',
  'faceOrPw',
  'cardOrfaceOrPw',
  'faceAndCard',
  'faceAndPw',
  'cardAndPw',
  'faceAndCardAndPw',
] as const;
export type DeviceVerifyMode = (typeof DEVICE_VERIFY_MODES)[number];

/**
 * Языки интерфейса терминала — `System/DeviceLanguage` (ISAPI). Те, что нужны
 * объектам заказчика; из них доступны объявленные терминалом.
 */
export const DEVICE_LANGUAGES = ['Russian', 'English', 'Kazak', 'Uzbek'] as const;
export type DeviceLanguage = (typeof DEVICE_LANGUAGES)[number];

/**
 * Тип контакта датчика двери и кнопки выхода: нормально замкнутый (НЗ) или
 * нормально разомкнутый (НО). На терминале — `alwaysClose` / `alwaysOpen`
 * (`Door/param`: `magneticType`, `openButtonType`).
 */
export const DOOR_CONTACT_TYPES = ['normallyClosed', 'normallyOpen'] as const;
export type DoorContactType = (typeof DOOR_CONTACT_TYPES)[number];

/**
 * Параметры двери. Пределы чисел зависят от терминала — их проверяет сервер
 * по capabilities; здесь — только «целое, не отрицательное».
 */
export const doorSettingsSchema = z.object({
  /** Время открытия замка, с. */
  openDuration: z.number().int('Целое число').min(1, 'Не меньше 1').nullable(),
  /** Тревога «дверь не закрыта» через столько секунд. */
  alarmTimeout: z.number().int('Целое число').min(0, 'Не меньше 0').nullable(),
  doorSensor: z.enum(DOOR_CONTACT_TYPES).nullable(),
  exitButton: z.enum(DOOR_CONTACT_TYPES).nullable(),
});

export type DoorSettingsDto = z.infer<typeof doorSettingsSchema>;

/**
 * Настройки устройства — полная замена (PUT), как у справочников. Дверь одна:
 * у F-KD-3323PMC `doorNo` 1…1 (ADR-0011); таблица хранит номер двери на будущее.
 */
export const saveDeviceSettingsSchema = z.object({
  /** Показывать ФИО на экране терминала при проходе (`AcsCfg.showName`). */
  showName: z.boolean().nullable(),
  verifyMode: z.enum(DEVICE_VERIFY_MODES).nullable(),
  language: z.enum(DEVICE_LANGUAGES).nullable(),
  door: doorSettingsSchema,
});

export type SaveDeviceSettingsDto = z.infer<typeof saveDeviceSettingsSchema>;

export interface SettingRange {
  min: number;
  max: number;
}

/** Что терминал умеет из наших настроек — по capabilities последнего подключения. */
export interface DeviceSettingsSupport {
  showName: boolean;
  verifyModes: DeviceVerifyMode[];
  languages: DeviceLanguage[];
  door: {
    /** `null` — терминал не сообщил пределов: настройка недоступна. */
    openDuration: SettingRange | null;
    alarmTimeout: SettingRange | null;
    doorSensor: DoorContactType[];
    exitButton: DoorContactType[];
  };
}

/** Последнее приведение терминала к настройкам — в памяти сервера, как состояние связи. */
export interface DeviceSettingsTerminalStatus {
  /** Когда настройки последний раз сверялись с терминалом без ошибки; `null` — с запуска сервера не сверялись. */
  checkedAt: string | null;
  /** Последняя запись на терминал с запуска сервера. */
  writtenAt: string | null;
  /** Почему не применилось; `null` — применилось или не пробовали. */
  error: { code: string; message: string } | null;
}

/** `GET /devices/:id/settings`. */
export interface DeviceSettingsView {
  settings: SaveDeviceSettingsDto;
  /** `null` — терминал ещё ни разу не подключался: что он умеет, неизвестно. */
  support: DeviceSettingsSupport | null;
  terminal: DeviceSettingsTerminalStatus;
}
