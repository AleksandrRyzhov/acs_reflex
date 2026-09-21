import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { setupZodLocale } from '@reflex/shared';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { createAppLogger } from './common/logging/app-logger';
import { AppConfigService } from './config/app-config.service';

async function bootstrap(): Promise<void> {
  // Русские сообщения валидации по умолчанию. Должно выполниться
  // до создания приложения, чтобы схемы собирались уже с локалью.
  setupZodLocale();

  const logger = createAppLogger();
  const app = await NestFactory.create(AppModule, { logger });

  // Cookie сессии подписывать не нужно: значение — случайный токен,
  // подделать его нельзя, а хранится в БД только хэш (см. AuthService).
  app.use(cookieParser());

  // Префикс /api — весь остальной путь nginx отдаёт под статику клиента.
  app.setGlobalPrefix('api');

  // Обработка SIGTERM и SIGINT: при остановке сервиса нужно
  // закрыть соединения с БД и дождаться завершения записи событий.
  // Без этого перезапуск на проходной может потерять проходы.
  app.enableShutdownHooks();

  const config = app.get(AppConfigService);
  await app.listen(config.port);

  logger.log(`Сервер запущен на порту ${config.port} (${config.nodeEnv})`);
}

void bootstrap();
