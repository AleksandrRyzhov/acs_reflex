import { z } from 'zod';
import { directoryNameSchema } from './common';

/**
 * Создание и изменение устройства — одна схема на оба случая.
 * Изменение в справочниках — полная замена редактируемых полей (PUT),
 * а не частичное обновление.
 */
export const saveDeviceSchema = z.object({
  name: directoryNameSchema,
});

export type SaveDeviceDto = z.infer<typeof saveDeviceSchema>;

/** HTTPS — по умолчанию: сертификат терминала закрепляется (ADR-0011, п. 4). */
export const DEVICE_SCHEMES = ['https', 'http'] as const;
export type DeviceScheme = (typeof DEVICE_SCHEMES)[number];

/** Направление проходов для отчётов; `null` — не задано. */
export const DEVICE_DIRECTIONS = ['in', 'out'] as const;
export type DeviceDirection = (typeof DEVICE_DIRECTIONS)[number];

/**
 * Кадры проходов (шаг 102, ADR-0017): `none` — не сохранять, `denied` — только
 * отказы, `all` — все. Хранятся `PASSAGE_PHOTOS_RETENTION_DAYS`.
 * `null` (по умолчанию) — не управляем: настройку терминала сервер не трогает,
 * кадров не хранит, пока оператор не выбрал режим.
 */
export const PASSAGE_PHOTO_MODES = ['none', 'denied', 'all'] as const;
export type PassagePhotoMode = (typeof PASSAGE_PHOTO_MODES)[number];

export const setPassagePhotosModeSchema = z.object({
  mode: z.enum(PASSAGE_PHOTO_MODES).nullable(),
});

export type SetPassagePhotosModeDto = z.infer<typeof setPassagePhotosModeSchema>;

/**
 * Принятие устройства: `new` → `adopted` (шаг 116); `replaced` — карантин:
 * по адресу принятого устройства ответил другой терминал (шаг 94).
 */
export const DEVICE_ADOPTION_STATES = ['new', 'adopted', 'replaced'] as const;
export type DeviceAdoptionState = (typeof DEVICE_ADOPTION_STATES)[number];

/** Включить / выключить устройство (шаг 96). */
export const setDeviceEnabledSchema = z.object({
  enabled: z.boolean(),
});

export type SetDeviceEnabledDto = z.infer<typeof setDeviceEnabledSchema>;

/**
 * Параметры подключения (шаг 92). Полная замена, как у справочников, кроме
 * пароля: он только на запись — сервер его не отдаёт, пустая строка значит
 * «оставить прежний».
 *
 * Адрес здесь проверяется только на непустоту: IP ли это и входит ли он в
 * разрешённые сети, решает сервер (`DEVICE_ALLOWED_NETWORKS` — настройка
 * сервера, клиент её не знает).
 */
export const saveDeviceConnectionSchema = z.object({
  host: z.string().trim().min(1, 'Укажите IP-адрес устройства').max(45, 'Не длиннее 45 символов'),
  // null — стандартный порт схемы (443 / 80).
  port: z.number().int('Целое число').min(1, 'От 1 до 65535').max(65535, 'От 1 до 65535').nullable(),
  scheme: z.enum(DEVICE_SCHEMES),
  login: z.string().trim().min(1, 'Укажите логин').max(32, 'Не длиннее 32 символов'),
  // Не trim: пробел в пароле — часть пароля.
  password: z.string().max(64, 'Не длиннее 64 символов'),
  direction: z.enum(DEVICE_DIRECTIONS).nullable(),
});

export type SaveDeviceConnectionDto = z.infer<typeof saveDeviceConnectionSchema>;

/** Отпечаток сертификата: SHA-256, `AB:CD:…` — как его показывают браузеры и openssl. */
export const certificateFingerprintSchema = z
  .string()
  .regex(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/, 'Некорректный отпечаток сертификата');

/**
 * Проверка связи. `trustedFingerprint` — отпечаток, который оператор видел и
 * подтвердил: сертификат закрепляется, только если терминал отдаёт именно его.
 */
export const probeDeviceSchema = z.object({
  trustedFingerprint: certificateFingerprintSchema.optional(),
});

export type ProbeDeviceDto = z.infer<typeof probeDeviceSchema>;

/** Устройство в списке/карточке. */
export interface DeviceItem {
  id: string;
  name: string;
  /** В скольких группах доступа используется устройство — объясняет, почему его нельзя удалить. */
  accessGroupCount: number;

  /** Адрес, логин и пароль заданы — с устройством можно связаться. */
  configured: boolean;
  host: string | null;
  port: number | null;
  scheme: DeviceScheme;
  login: string | null;
  /** Сам пароль наружу не выходит никогда. */
  hasPassword: boolean;
  direction: DeviceDirection | null;
  /** `null` — не управляем (оператор режим не выбирал). */
  passagePhotosMode: PassagePhotoMode | null;
  /** Выключено — связь не держим (обслуживание); терминал при этом продолжает пускать. */
  enabled: boolean;
  adoptionState: DeviceAdoptionState;
  /** Отпечаток закреплённого сертификата; `null` — HTTP или ещё не подтверждён. */
  certificateFingerprint: string | null;

  /** Идентичность, прочитанная при последней успешной проверке связи. */
  model: string | null;
  serialNumber: string | null;
  macAddress: string | null;
  firmwareVersion: string | null;

  createdAt: string;
  updatedAt: string;
}

/** Что терминал сообщил о себе (`/ISAPI/System/deviceInfo`). */
export interface DeviceIdentity {
  model: string | null;
  serialNumber: string | null;
  macAddress: string | null;
  firmwareVersion: string | null;
}

/**
 * Сводка возможностей — для оператора, чтобы увидеть, что терминал подходит.
 * `null` у ёмкости — терминал её не сообщил.
 */
export interface DeviceCapabilitySummary {
  maxPersons: number | null;
  maxCards: number | null;
  maxFaces: number | null;
  cards: boolean;
  faces: boolean;
  events: boolean;
  captureFace: boolean;
  captureCard: boolean;
  doorControl: boolean;
}

/**
 * Состояние связи сервера с устройством (шаг 94, stage2-devices.md, «Архитектура»):
 * - `unconfigured`     — нет адреса или пароля, сертификат HTTPS не подтверждён,
 *                        адрес вне разрешённых сетей, пароль зашифрован другим ключом;
 * - `connecting`       — первое подключение ещё не завершилось;
 * - `online`           — на связи;
 * - `offline`          — нет связи, повтор по расписанию (пауза растёт до минуты);
 * - `authFailed`       — терминал не принял пароль: связь остановлена до смены пароля
 *                        или повторной проверки связи оператором;
 * - `identityMismatch` — отвечает другой терминал (серийный номер, MAC, сертификат);
 * - `unsupported`      — терминал не умеет обязательного;
 * - `disabled`         — выключено оператором.
 */
export const DEVICE_CONNECTION_STATES = [
  'unconfigured',
  'connecting',
  'online',
  'offline',
  'authFailed',
  'identityMismatch',
  'unsupported',
  'disabled',
] as const;
export type DeviceConnectionState = (typeof DEVICE_CONNECTION_STATES)[number];

/** Число записей на терминале (UserInfo/Count, CardInfo/Count, FDLib/Count); `null` — не сообщил. */
export interface DeviceRecordCounts {
  persons: number | null;
  cards: number | null;
  faces: number | null;
}

/**
 * Состояние связи — `GET /devices/:id/status`. Живёт в памяти сервера: после
 * перезапуска время начала состояния неизвестно, пока устройство не ответит.
 */
export interface DeviceStatus {
  deviceId: string;
  state: DeviceConnectionState;
  /** Когда устройство перешло в это состояние; `null` — не отслеживалось с запуска сервера. */
  since: string | null;
  /** Причина состояния — в том же виде, что ошибка API; `null` — причины нет (на связи). */
  error: { code: string; message: string } | null;
  /** Следующая попытка подключения; `null` — не запланирована (на связи или остановлено). */
  nextAttemptAt: string | null;
  /** Последний успешный обмен с устройством с запуска сервера. */
  lastSeenAt: string | null;
  /** Счётчики, прочитанные при последнем подключении. */
  counts: DeviceRecordCounts | null;
  /**
   * Счётчики изменились, пока связи не было: на терминале что-то меняли не
   * через систему. Повод для глубокой сверки (шаг 117).
   */
  countsChanged: boolean;
  /** Часы терминала при последней проверке (шаг 97); `null` — с запуска сервера не проверялись. */
  clock: DeviceClockStatus | null;
}

/**
 * Итог последней проверки часов терминала (шаг 97, stage2-devices.md, «Время»):
 * - `inSync`    — расхождение в пределах допуска, пояс и режим верные;
 * - `corrected` — время, пояс или режим выставлены сервером;
 * - `untrusted` — часам сервера нет доверия: время терминалу не выставлялось;
 * - `failed`    — терминал не отдал время или не принял его (причина — в `error`).
 */
export const DEVICE_CLOCK_OUTCOMES = ['inSync', 'corrected', 'untrusted', 'failed'] as const;
export type DeviceClockOutcome = (typeof DEVICE_CLOCK_OUTCOMES)[number];

/** Часы терминала — живут в памяти сервера, как и состояние связи. */
export interface DeviceClockStatus {
  outcome: DeviceClockOutcome;
  /** Когда проверено. */
  checkedAt: string;
  /** Время терминала в момент проверки; `null` — прочитать не удалось. */
  deviceTime: string | null;
  /** Терминал минус сервер, мс, до поправки: плюс — спешит, минус — отстаёт. */
  skewMs: number | null;
  /** `manual` / `NTP` — как сообщил терминал. */
  timeMode: string | null;
  /** Смещение пояса терминала, минуты к востоку от UTC. */
  utcOffsetMinutes: number | null;
  /** Последняя поправка с запуска сервера. */
  correctedAt: string | null;
  error: { code: string; message: string } | null;
}

/**
 * Часы сервера (шаг 97): доверяем ли им настолько, чтобы выставлять время
 * терминалам. Источник доверия:
 * - `forced`      — задано переменной `DEVICE_CLOCK_TRUST` (`trusted` или `never`);
 * - `systemd`     — systemd-timesyncd подтвердил синхронизацию;
 * - `operator`    — оператор подтвердил время после загрузки сервера;
 * - `development` — режим разработки.
 */
export const SERVER_CLOCK_TRUST_SOURCES = ['forced', 'systemd', 'operator', 'development'] as const;
export type ServerClockTrustSource = (typeof SERVER_CLOCK_TRUST_SOURCES)[number];

export interface ServerClockStatus {
  trusted: boolean;
  /** Почему доверяем или (для `forced`) почему нет; `null` — не доверяем и подтверждения нет. */
  source: ServerClockTrustSource | null;
  /** Время сервера в момент ответа — оператор сверяет его со своими часами. */
  serverTime: string;
  /** Смещение пояса сервера, минуты к востоку от UTC: его получают терминалы. */
  utcOffsetMinutes: number;
  /** Подтверждение оператора возможно: доверие не задано переменной и ещё не получено. */
  canConfirm: boolean;
  /** Медиана расхождения часов терминалов с сервером, мс; `null` — не с чем сравнить. */
  devicesMedianSkewMs: number | null;
  /** Часы терминалов в среднем расходятся с сервером больше чем на 2 мин — похоже, неверно время сервера. */
  suspect: boolean;
}

/**
 * Итог проверки связи.
 *
 * `certificateUntrusted` — терминал по HTTPS отдал сертификат, который ещё не
 * закреплён (первое подключение) или отличается от закреплённого. Пароль ему
 * не отправлялся: оператор сначала подтверждает отпечаток.
 */
export type DeviceProbeResult =
  | {
      outcome: 'certificateUntrusted';
      fingerprint: string;
      /** Прежний закреплённый — если сертификат сменился. */
      pinnedFingerprint: string | null;
    }
  | {
      outcome: 'connected';
      identity: DeviceIdentity;
      capabilities: DeviceCapabilitySummary;
      /** `null` — HTTP. */
      certificate: { fingerprint: string; pinnedNow: boolean } | null;
    };
