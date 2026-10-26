/**
 * Адреса тестовых серверов Postgres по умолчанию — `docker-compose.test.yml` (ADR-0037).
 *
 * Служебная база `postgres`: к ней подключаются, чтобы создавать и удалять
 * базы файлов; сами тесты работают в своих копиях шаблона (`e2e-database.ts`).
 * Задать другие — `TEST_DATABASE_URL` / `TEST_LOAD_DATABASE_URL` в окружении.
 */

/** unit, integration, e2e: база в памяти, без fsync. */
export const TEST_DATABASE_URL_DEFAULT = 'postgresql://reflex:reflex@127.0.0.1:5433/postgres';

/** `*.load.spec.ts`: запись на диск, настройки Postgres устройства. */
export const TEST_LOAD_DATABASE_URL_DEFAULT = 'postgresql://reflex:reflex@127.0.0.1:5434/postgres';

/** Задаёт адреса тестовых серверов, если их нет в окружении. Общая для preload `bun test` и `scripts/test.ts`. */
export function applyTestDatabaseEnv(env: NodeJS.ProcessEnv = process.env): void {
  env.TEST_DATABASE_URL ||= TEST_DATABASE_URL_DEFAULT;
  env.TEST_LOAD_DATABASE_URL ||= TEST_LOAD_DATABASE_URL_DEFAULT;
  // Безусловно, а не ||=: Bun уже загрузил .env разработчика, и код теста,
  // прочитавший DATABASE_URL (ConfigModule, спек, дочерний процесс), попал бы в
  // его данные. Так он попадает на тестовый сервер.
  env.DATABASE_URL = env.TEST_DATABASE_URL;
}
