import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { WorkerPool } from './worker-pool';
import { WORKER_POOL_SETTINGS, workerPoolSettingsFor } from './worker-pool.settings';

/**
 * Пул фоновых потоков (ADR-0050) — один на сервер, как пул соединений с БД:
 * глобальный, чтобы модули с тяжёлой работой (отчёты, с шага 254 — фото) делили
 * одни потоки и один сторож памяти.
 */
@Global()
@Module({
  providers: [
    WorkerPool,
    {
      provide: WORKER_POOL_SETTINGS,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => workerPoolSettingsFor(config.memoryProfile),
    },
  ],
  exports: [WorkerPool],
})
export class WorkersModule {}
