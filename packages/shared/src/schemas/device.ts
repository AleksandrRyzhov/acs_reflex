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
