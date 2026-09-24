import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfigService } from '../config/app-config.service';

/**
 * Публичный API AppConfigService — keyof класса не включает private-поля.
 *
 * Тип выведен из класса, а не описан вручную: новый геттер в
 * AppConfigService, для которого здесь нет значения, даёт ошибку
 * компиляции, а не тихий `undefined` в рантайме e2e-теста. Так уже
 * упускали `eventsRetentionDays` (шаг 42) — порог ротации партиций
 * в EventsPartitionService получал `Invalid Date`, и ни один тест
 * этого не заметил.
 */
/** Фиксированный мастер-ключ пин-кодов для тестов — не секрет, в бою ключ генерируется на устройстве. */
export const TEST_PIN_MASTER_KEY = Buffer.alloc(32, 1).toString('base64');

export type TestAppConfig = { readonly [K in keyof AppConfigService]: AppConfigService[K] };

/**
 * Единственная подделка AppConfigService для всех e2e-тестов.
 *
 * ```ts
 * .overrideProvider(AppConfigService)
 * .useValue(createTestAppConfig({ databaseUrl: database.databaseUrl, licensePublicKey }))
 * ```
 */
export function createTestAppConfig(
  required: { databaseUrl: string; licensePublicKey: string },
  overrides: Partial<TestAppConfig> = {},
): TestAppConfig {
  return {
    nodeEnv: 'test',
    isTest: true,
    isProduction: false,
    port: 0,
    devHwidFile: process.env.DEV_HWID_FILE ?? '.hwid.dev.json',
    allowedOrigins: ['http://localhost:5173'],
    eventsRetentionDays: 365,
    pinMasterKey: TEST_PIN_MASTER_KEY,
    // Временный каталог, а не data/photos рабочей копии. Тест фото задаёт
    // свой через mkdtemp; остальные e2e сюда ничего не пишут.
    photoStorageDir: join(tmpdir(), 'reflex-test-photos'),
    photoXAccelPrefix: null,
    databaseUrl: required.databaseUrl,
    licensePublicKey: required.licensePublicKey,
    ...overrides,
  };
}
