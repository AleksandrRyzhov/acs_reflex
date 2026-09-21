import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AppConfigModule } from './config/config.module';
import { HealthModule } from './modules/health/health.module';

/**
 * Корневой модуль приложения.
 *
 * Глобальный фильтр исключений регистрируется здесь, а не в main.ts,
 * чтобы он участвовал в DI и был доступен в тестах через
 * Test.createTestingModule.
 */
@Module({
  imports: [AppConfigModule, HealthModule],
  providers: [
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
})
export class AppModule {}
