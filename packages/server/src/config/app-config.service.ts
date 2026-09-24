import { resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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

  get eventsRetentionDays(): number {
    return this.config.get('EVENTS_RETENTION_DAYS', { infer: true });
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

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get isTest(): boolean {
    return this.nodeEnv === 'test';
  }
}
