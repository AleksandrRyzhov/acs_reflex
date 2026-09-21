import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService } from './app-config.service';
import { parseEnv } from './env.schema';

/**
 * Глобальный модуль конфигурации.
 *
 * Валидирует переменные окружения при старте: некорректная
 * конфигурация роняет приложение сразу, а не в момент первого
 * обращения к недостающему значению.
 */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // .env лежит в корне монорепозитория, а рабочим каталогом
      // может быть как корень, так и packages/server.
      envFilePath: ['.env', '../../.env'],
      // Валидация через Zod, а не Joi: схема Zod уже используется
      // для DTO, вторая библиотека валидации не нужна.
      validate: parseEnv,
    }),
  ],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
