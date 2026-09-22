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
    databaseUrl: required.databaseUrl,
    licensePublicKey: required.licensePublicKey,
    ...overrides,
  };
}
