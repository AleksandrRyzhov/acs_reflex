import { z } from 'zod';

/**
 * Параметры двери и терминала (шаг 121, stage2-devices.md, «Настройки»).
 *
 * Все параметры задаёт система — «оставить как на устройстве» нет. Страница
 * устройства показывает их прочитанными с терминала (`POST …/settings/read`),
 * сохранение пишет на терминал сразу, затем в базу; сервер держит их на
 * терминале: читает объект, сравнивает свои поля и пишет объект целиком,
 * только если они разошлись (при подключении и раз в час).
 *
 * `null` в сохранении — только у поля, которого терминал не поддерживает
 * (нет в capabilities): его некуда записать. У поддерживаемого — ошибка поля.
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
 * Расстояние распознавания лица, м — `FaceCompareCond.maxDistance`; `auto` —
 * терминал решает сам. Терминал объявляет ещё `2` — заказчику не нужно.
 * Строками, как у терминала (`<maxDistance>auto</maxDistance>`).
 */
export const DEVICE_FACE_DISTANCES = ['auto', '0.5', '1', '1.5'] as const;
export type DeviceFaceDistance = (typeof DEVICE_FACE_DISTANCES)[number];

/** Уровень защиты от спуфинга — `CardReaderCfg.liveDetLevelSet`: общий, расширенный, профессиональный. */
export const DEVICE_ANTI_SPOOFING_LEVELS = ['general', 'enhancive', 'professional'] as const;
export type DeviceAntiSpoofingLevel = (typeof DEVICE_ANTI_SPOOFING_LEVELS)[number];

/**
 * Что делать с лицом без маски — `maskDetection.noMaskStrategy`: пустить
 * молча, пустить с напоминанием, не пускать.
 */
export const DEVICE_NO_MASK_STRATEGIES = ['noTipsAndOpenDoor', 'tipsAndOpenDoor', 'tipsAndNotOpenDoor'] as const;
export type DeviceNoMaskStrategy = (typeof DEVICE_NO_MASK_STRATEGIES)[number];

/**
 * Распознавание лиц, эко-режим и маска (вне плана, по запросу заказчика,
 * образцы — разведка В19). Пути — как у полей формы и `fieldErrors`:
 * значение лежит в `face` / `eco` / `mask` сохранения.
 *
 * - вкл/выкл — есть ли поле у терминала;
 * - числа — пределы из capabilities терминала;
 * - варианты — из списков выше, объявленные терминалом.
 */
export const RECOGNITION_FLAGS = ['face.antiSpoofing', 'eco.enabled', 'mask.enabled'] as const;
export type RecognitionFlag = (typeof RECOGNITION_FLAGS)[number];

export const RECOGNITION_RANGES = [
  'face.pitch',
  'face.yaw',
  'face.qualityScore',
  'face.qualityThreshold1',
  'face.matchThreshold1',
  'face.matchThresholdN',
  'face.recognitionTimeout',
  'eco.changeThreshold',
  'eco.matchThreshold1',
  'eco.matchThresholdN',
  'eco.maskMatchThreshold1',
  'eco.maskMatchThresholdN',
  'mask.matchThreshold1',
  'mask.matchThresholdN',
] as const;
export type RecognitionRange = (typeof RECOGNITION_RANGES)[number];

export const RECOGNITION_OPTIONS = {
  'face.antiSpoofingLevel': DEVICE_ANTI_SPOOFING_LEVELS,
  'mask.noMaskStrategy': DEVICE_NO_MASK_STRATEGIES,
} as const;
export type RecognitionOption = keyof typeof RECOGNITION_OPTIONS;

export type RecognitionPath = RecognitionFlag | RecognitionRange | RecognitionOption;
export const RECOGNITION_PATHS: readonly RecognitionPath[] = [
  ...RECOGNITION_FLAGS,
  ...RECOGNITION_RANGES,
  ...(Object.keys(RECOGNITION_OPTIONS) as RecognitionOption[]),
];

/** Число 0 и больше; верхний предел — терминала (capabilities), его проверяет сервер. */
const recognitionNumber = () => z.number().int('Целое число').min(0, 'Не меньше 0').nullable();

/** Распознавание лиц. */
export const faceSettingsSchema = z.object({
  /** Анти-спуфинг (`CardReaderCfg.livingBodyDetect`). */
  antiSpoofing: z.boolean().nullable(),
  antiSpoofingLevel: z.enum(DEVICE_ANTI_SPOOFING_LEVELS).nullable(),
  /** Угол наклона и поворота головы, ° (`FaceCompareCond.pitch` / `yaw`). */
  pitch: recognitionNumber(),
  yaw: recognitionNumber(),
  /** Оценка качества лица для применения (`FaceCompareCond.faceScore`). */
  qualityScore: recognitionNumber(),
  /** Порог качества лица 1:1 (`FaceCompareCond.faceScoreThreshold1`). */
  qualityThreshold1: recognitionNumber(),
  /** Порог соответствия 1:1 и 1:N (`CardReaderCfg.faceMatchThreshold1` / `N`). */
  matchThreshold1: recognitionNumber(),
  matchThresholdN: recognitionNumber(),
  /** Время ожидания при распознавании, с (`CardReaderCfg.faceRecogizeTimeOut`). */
  recognitionTimeout: recognitionNumber(),
});

/** Эко-режим (`IdentityTerminal.ecoMode`): в темноте терминал узнаёт по своим, более мягким порогам. */
export const ecoSettingsSchema = z.object({
  enabled: z.boolean().nullable(),
  /** Порог включения эко-режима (`changeThreshold`). */
  changeThreshold: recognitionNumber(),
  matchThreshold1: recognitionNumber(),
  matchThresholdN: recognitionNumber(),
  maskMatchThreshold1: recognitionNumber(),
  maskMatchThresholdN: recognitionNumber(),
});

/** Обнаружение маски (`maskDetection`) и пороги лица в маске (`CardReaderCfg.maskFaceMatchThreshold1` / `N`). */
export const maskSettingsSchema = z.object({
  enabled: z.boolean().nullable(),
  noMaskStrategy: z.enum(DEVICE_NO_MASK_STRATEGIES).nullable(),
  matchThreshold1: recognitionNumber(),
  matchThresholdN: recognitionNumber(),
});

export type FaceSettingsDto = z.infer<typeof faceSettingsSchema>;
export type EcoSettingsDto = z.infer<typeof ecoSettingsSchema>;
export type MaskSettingsDto = z.infer<typeof maskSettingsSchema>;

/** Ничего не известно: терминал не отдал, в базе нет. */
export function emptyRecognitionSettings(): { face: FaceSettingsDto; eco: EcoSettingsDto; mask: MaskSettingsDto } {
  return {
    face: {
      antiSpoofing: null,
      antiSpoofingLevel: null,
      pitch: null,
      yaw: null,
      qualityScore: null,
      qualityThreshold1: null,
      matchThreshold1: null,
      matchThresholdN: null,
      recognitionTimeout: null,
    },
    eco: { enabled: null, changeThreshold: null, matchThreshold1: null, matchThresholdN: null, maskMatchThreshold1: null, maskMatchThresholdN: null },
    mask: { enabled: null, noMaskStrategy: null, matchThreshold1: null, matchThresholdN: null },
  };
}

/** Значение распознавания по пути: `recognitionValue(dto, 'face.pitch')`. */
export function recognitionValue(
  settings: { face: FaceSettingsDto; eco: EcoSettingsDto; mask: MaskSettingsDto },
  path: RecognitionPath,
): boolean | number | string | null {
  const [group, field] = path.split('.') as ['face' | 'eco' | 'mask', string];
  return (settings[group] as Record<string, boolean | number | string | null>)[field] ?? null;
}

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
  /** Контакт замка, НЗ/НО (`Configuration/lockType`). */
  lock: z.enum(DOOR_CONTACT_TYPES).nullable(),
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
  /** Расстояние распознавания лица, м (`FaceCompareCond.maxDistance`). */
  faceDistance: z.enum(DEVICE_FACE_DISTANCES).nullable(),
  door: doorSettingsSchema,
  face: faceSettingsSchema,
  eco: ecoSettingsSchema,
  mask: maskSettingsSchema,
  /**
   * Кадры проходов (шаг 102, `AcsCfg.uploadVerificationPic`). Не nullable:
   * capabilities о них молчат (ADR-0017); у терминала без поля «не снимать» —
   * не запись, «снимать» — `device.notSupported`.
   */
  passagePhotos: z.boolean(),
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
  faceDistances: DeviceFaceDistance[];
  door: {
    /** `null` — терминал не сообщил пределов: настройка недоступна. */
    openDuration: SettingRange | null;
    alarmTimeout: SettingRange | null;
    doorSensor: DoorContactType[];
    exitButton: DoorContactType[];
    lock: DoorContactType[];
  };
  /** Распознавание, эко-режим, маска — по путям `RECOGNITION_*`. */
  recognition: {
    /** `true` — переключатель у терминала есть. */
    flags: Record<RecognitionFlag, boolean>;
    /** `null` — терминал не сообщил пределов: настройка недоступна. */
    ranges: Record<RecognitionRange, SettingRange | null>;
    options: {
      'face.antiSpoofingLevel': DeviceAntiSpoofingLevel[];
      'mask.noMaskStrategy': DeviceNoMaskStrategy[];
    };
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

/** `GET /devices/:id/settings` — что известно без терминала. */
export interface DeviceSettingsView {
  /** `null` — терминал ещё ни разу не подключался: что он умеет, неизвестно. */
  support: DeviceSettingsSupport | null;
  terminal: DeviceSettingsTerminalStatus;
}

/**
 * `POST /devices/:id/settings/read` — параметры, как их сейчас отдаёт терминал.
 * `null` у поля — терминал его не отдал (не поддерживает) или значение вне
 * наших списков (режим с отпечатком и т.п.): оператор выбирает своё.
 */
export interface DeviceSettingsReading {
  values: Omit<SaveDeviceSettingsDto, 'passagePhotos'> & { passagePhotos: boolean | null };
  support: DeviceSettingsSupport | null;
  readAt: string;
}
