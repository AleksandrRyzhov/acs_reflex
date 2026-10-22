import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { setupZodLocale } from '@reflex/shared';
import { configureApp } from './app.setup';
import { AppModule } from './app.module';
import { installGracefulShutdown } from './common/lifecycle/graceful-shutdown';
import { createAppLogger } from './common/logging/app-logger';
import { AppConfigService } from './config/app-config.service';

// Снаружи bootstrap: им же пишется причина неудачного запуска.
const logger = createAppLogger();

async function bootstrap(): Promise<void> {
  // Русские сообщения валидации по умолчанию. Должно выполниться
  // до создания приложения, чтобы схемы собирались уже с локалью.
  setupZodLocale();

  const app = await NestFactory.create(AppModule, { logger });

  configureApp(app);

  // SIGTERM (systemd) и SIGINT (Ctrl+C) — аккуратная остановка: закрыть
  // соединения с БД и дождаться записи событий и применённого на терминалы.
  // Иначе перезапуск на проходной может потерять проходы. Вместо
  // app.enableShutdownHooks(): тот не ограничивает остановку по времени и не
  // даёт прервать её повторным Ctrl+C (common/lifecycle/graceful-shutdown.ts).
  // До этой строки сигнал убивает процесс сразу — сохранять ещё нечего.
  installGracefulShutdown({ close: () => app.close(), logger });

  const config = app.get(AppConfigService);
  await app.listen(config.port, config.host);

  logger.log(`Сервер запущен на ${config.host}:${config.port} (${config.nodeEnv})`);
}

// A failed listen (port taken) must not leave a half-started process behind:
// the device runtime is already running by then and would keep polling
// terminals next to the instance that owns the port, while the API is dead.
// Nest logs DI failures itself, but not errors thrown from lifecycle hooks
// (e.g. a query in onModuleInit while Postgres is still recovering) — without
// this line the process dies with a bare "Exited with code 1".
bootstrap().catch((error: unknown) => {
  logger.error('Server failed to start', error instanceof Error ? error.stack : String(error), 'Bootstrap');
  process.exit(1);
});
