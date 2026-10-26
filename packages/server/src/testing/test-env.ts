/**
 * Preload `bun test` (bunfig.toml): обязательные переменные окружения сервера
 * — тестовые, если их не задали.
 *
 * e2e подменяют AppConfigService (`createTestAppConfig`), но ConfigModule всё
 * равно проверяет process.env при импорте AppModule — без `.env` разработчика
 * (CI) падали бы все e2e-файлы. Заданные значения не трогаются — кроме
 * DATABASE_URL: он всегда указывает на тестовый сервер (ADR-0037), а не на
 * базу разработки из `.env`.
 */
import { TEST_PIN_MASTER_KEY } from './test-app-config';
import { applyTestDatabaseEnv } from './test-databases';

process.env.PIN_MASTER_KEY ||= TEST_PIN_MASTER_KEY;
applyTestDatabaseEnv();

// Прямой `bun test <файл>` (без scripts/test.ts, который передаёт имя шаблона):
// шаблон готовится здесь — у preload нет таймаута `beforeAll` (5 с без
// --timeout), а первая сборка дольше. Сервер не отвечает — пропустить: файлам
// без БД он не нужен, а файл с БД сам упадёт с понятной ошибкой подключения.
if (!process.env.TEST_DATABASE_TEMPLATE) {
  const { prepareTestTemplate, testServerReachable } = await import('./e2e-database');
  const serverUrl = process.env.TEST_DATABASE_URL!;
  if (await testServerReachable(serverUrl)) {
    process.env.TEST_DATABASE_TEMPLATE = (await prepareTestTemplate(serverUrl)).name;
  }
}
