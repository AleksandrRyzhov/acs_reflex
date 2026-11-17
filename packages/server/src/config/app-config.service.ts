import { resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MEMORY_PROFILES, type MemoryProfile } from '../common/memory-profile/memory-profile';
import type { Env } from './env.schema';

/**
 * Типобезопасный доступ к конфигурации.
 *
 * Обёртка над ConfigService нужна, чтобы в коде не встречалось
 * `config.get<number>('PORT')` со строковым ключом и ручным указанием
 * типа: опечатка в таком ключе обнаружится только в рантайме.
 * Здесь же всё проверяется компилятором.
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get nodeEnv(): Env['NODE_ENV'] {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get host(): string {
    return this.config.get('HOST', { infer: true });
  }

  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get licensePublicKey(): string {
    return this.config.get('LICENSE_PUBLIC_KEY', { infer: true });
  }

  get devHwidFile(): string | undefined {
    // В production подмена HWID недопустима независимо от переменной:
    // иначе лицензирование обходится одним файлом рядом с приложением.
    if (this.isProduction) return undefined;
    return this.config.get('DEV_HWID_FILE', { infer: true });
  }

  get allowedOrigins(): string[] {
    return this.config.get('ALLOWED_ORIGINS', { infer: true });
  }

  /** Origin без завершающего `/`; `null` — не задан (шаг 143). */
  get publicBaseUrl(): string | null {
    return this.config.get('PUBLIC_BASE_URL', { infer: true }) ?? null;
  }

  get pinMasterKey(): string {
    return this.config.get('PIN_MASTER_KEY', { infer: true });
  }

  /** Абсолютный путь: иначе смысл пути зависел бы от каталога, из которого запущен сервер. */
  get photoStorageDir(): string {
    return resolve(this.config.get('PHOTO_STORAGE_DIR', { infer: true }));
  }

  /** `null` — сервер отдаёт файлы фото сам, без nginx. */
  get photoXAccelPrefix(): string | null {
    return this.config.get('PHOTO_X_ACCEL_PREFIX', { infer: true }) || null;
  }

  get deviceWorkersEnabled(): boolean {
    return this.config.get('DEVICE_WORKERS_ENABLED', { infer: true });
  }

  get deviceDebug(): boolean {
    return this.config.get('DEVICE_DEBUG', { infer: true });
  }

  get deviceClockTrust(): Env['DEVICE_CLOCK_TRUST'] {
    return this.config.get('DEVICE_CLOCK_TRUST', { infer: true });
  }

  /** CIDR-строки, уже проверенные схемой. */
  get deviceAllowedNetworks(): string[] {
    return this.config.get('DEVICE_ALLOWED_NETWORKS', { infer: true });
  }

  get memoryProfile(): MemoryProfile {
    return MEMORY_PROFILES[this.config.get('MEMORY_PROFILE', { infer: true })];
  }

  /** Абсолютный путь — по той же причине, что у photoStorageDir. */
  get passagePhotosDir(): string {
    return resolve(this.config.get('PASSAGE_PHOTOS_DIR', { infer: true }));
  }

  /** Только первый запуск (ADR-0047, п. 2): срок — в `StorageSettingsService`. `undefined` — не задана. */
  get passagePhotosRetentionDays(): number | undefined {
    return this.config.get('PASSAGE_PHOTOS_RETENTION_DAYS', { infer: true });
  }

  /** Абсолютный путь — по той же причине, что у photoStorageDir. */
  get reportOriginalsDir(): string {
    return resolve(this.config.get('REPORT_ORIGINALS_DIR', { infer: true }));
  }

  /** Только первый запуск (ADR-0047, п. 2); `0` — не хранить, `undefined` — не задана. */
  get reportOriginalsRetentionDays(): number | undefined {
    return this.config.get('REPORT_ORIGINALS_RETENTION_DAYS', { infer: true });
  }

  /** Абсолютный путь — по той же причине, что у photoStorageDir. */
  get intercomSnapshotsDir(): string {
    return resolve(this.config.get('INTERCOM_SNAPSHOTS_DIR', { infer: true }));
  }

  /** Только первый запуск (ADR-0047, п. 2). `undefined` — не задана. */
  get intercomSnapshotRetentionDays(): number | undefined {
    return this.config.get('INTERCOM_SNAPSHOT_RETENTION_DAYS', { infer: true });
  }

  /** Абсолютный путь файла состояния бэкапа; `null` — бэкап здесь не ведётся. */
  get backupStatusFile(): string | null {
    const file = this.config.get('BACKUP_STATUS_FILE', { infer: true });
    return file ? resolve(file) : null;
  }

  /** Домофония включена (ADR-0052). Читается при запуске; выключена — фоновая часть не стартует, маршруты 404. */
  get intercomEnabled(): boolean {
    return this.config.get('INTERCOM_ENABLED', { infer: true });
  }

  /** UDP-порт SIP-станции; `0` — свободный (тесты). */
  get intercomSipPort(): number {
    return this.config.get('INTERCOM_SIP_PORT', { infer: true });
  }

  /** Адрес привязки SIP-станции. */
  get intercomSipBind(): string {
    return this.config.get('INTERCOM_SIP_BIND', { infer: true });
  }

  /** Адрес станции для терминала. `null` — вычислить по интерфейсу к терминалу. */
  get intercomSipAdvertisedHost(): string | null {
    return this.config.get('INTERCOM_SIP_ADVERTISED_HOST', { infer: true }) ?? null;
  }

  /** Диапазон UDP RTP. `ephemeral` — порт назначает ОС (тесты). */
  get intercomRtpPorts(): Env['INTERCOM_RTP_PORTS'] {
    return this.config.get('INTERCOM_RTP_PORTS', { infer: true });
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get isTest(): boolean {
    return this.nodeEnv === 'test';
  }
}
