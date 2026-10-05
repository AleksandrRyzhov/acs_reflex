import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { setupZodLocale } from '@reflex/shared';
import { configureApp } from './app.setup';
import { AppModule } from './app.module';
import { createAppLogger } from './common/logging/app-logger';
import { AppConfigService } from './config/app-config.service';
import 'node:process';

async function bootstrap(): Promise<void> {
  // Русские сообщения валидации по умолчанию. Должно выполниться
  // до создания приложения, чтобы схемы собирались уже с локалью.
  setupZodLocale();

  const logger = createAppLogger();
  const app = await NestFactory.create(AppModule, { logger });

  configureApp(app);

  // Обработка SIGTERM и SIGINT: при остановке сервиса нужно
  // закрыть соединения с БД и дождаться завершения записи событий.
  // Без этого перезапуск на проходной может потерять проходы.
  app.enableShutdownHooks();

  const config = app.get(AppConfigService);
  await app.listen(config.port, config.host);

  logger.log(`Сервер запущен на ${config.host}:${config.port} (${config.nodeEnv})`);
}

// A failed listen (port taken) must not leave a half-started process behind:
// the device runtime is already running by then and would keep polling
// terminals next to the instance that owns the port, while the API is dead.
bootstrap().catch(() => {
  // Nest has already logged the cause.
  process.exit(1);
});

process.on('SIGINT', async () => {
  console.log('Shutting down...');
  process.exit(0);
});
