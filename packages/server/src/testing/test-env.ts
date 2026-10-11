/**
 * Preload `bun test` (bunfig.toml): обязательные переменные окружения сервера
 * — тестовые, если их не задали.
 *
 * e2e подменяют AppConfigService (`createTestAppConfig`), но ConfigModule всё
 * равно проверяет process.env при импорте AppModule — без `.env` разработчика
 * (CI) падали бы все e2e-файлы. Заданные значения не трогаются; DATABASE_URL
 * подставить нечем — он указывает на настоящую тестовую базу.
 */
import { TEST_PIN_MASTER_KEY } from './test-app-config';

process.env.PIN_MASTER_KEY ||= TEST_PIN_MASTER_KEY;
