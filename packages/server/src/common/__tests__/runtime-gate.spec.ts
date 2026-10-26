import 'reflect-metadata';

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { HealthController } from '../../modules/health/health.controller';
import { HealthService } from '../../modules/health/health.service';
import { DeviceDiagnosticsService } from '../../modules/devices/diagnostics/device-diagnostics.service';
import { DeviceClocks } from '../../modules/devices/runtime/device-clocks';
import { LicenseService } from '../../modules/license/license.service';
import { PinKeyCheckService } from '../../modules/personas/pin/pin-key-check.service';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';

/**
 * Закрепляет результат GATE-шага 3: NestJS работает на Bun.
 *
 * Проверяется на настоящем AppModule, а не на учебном примере.
 * Тест защищает от регрессии при обновлении Bun или NestJS и от
 * случайного удаления опций декораторов из корневого tsconfig.json
 * (см. docs/adr/0002-bun-nestjs-decorators.md).
 */
describe('GATE: NestJS на Bun', () => {
  let database: E2eDatabase;
  let AppModule: Type;

  beforeAll(async () => {
    // Конфигурация — настоящая, из окружения: ConfigModule проверяет его при
    // импорте AppModule, поэтому адрес базы файла задаётся до импорта.
    database = await createE2eDatabase('runtime-gate');
    process.env.DATABASE_URL = database.databaseUrl;
    ({ AppModule } = await import('../../app.module'));
  });

  afterAll(async () => {
    await database?.drop();
  });

  it('собирает корневой модуль и внедряет зависимости', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const service = moduleRef.get(HealthService);
    const config = moduleRef.get(AppConfigService);

    expect(controller).toBeInstanceOf(HealthController);
    expect(service).toBeInstanceOf(HealthService);
    expect(config).toBeInstanceOf(AppConfigService);

    // Значение проходит через DI: сервис получил конфигурацию. Статус зависит
    // от машины (часы, база), здесь важна только сборка.
    const health = await service.check();
    expect(health.environment).toBe(config.nodeEnv);
    expect(health.version).toBeString();

    await moduleRef.close();
  });

  it('emitDecoratorMetadata испускает типы параметров конструктора', () => {
    const paramTypes = Reflect.getMetadata('design:paramtypes', HealthController) as unknown[];

    // Без emitDecoratorMetadata здесь был бы undefined,
    // и DI не смог бы определить, что внедрять в конструктор.
    expect(paramTypes).toBeDefined();
    expect(paramTypes).toEqual([HealthService]);
    // Классы — по типам параметров; генератор превью и FREE_DISK_SPACE — по токенам @Inject.
    const serviceParamTypes = Reflect.getMetadata('design:paramtypes', HealthService) as unknown[];
    expect(serviceParamTypes.slice(0, 6)).toEqual([
      PrismaService,
      AppConfigService,
      LicenseService,
      DeviceClocks,
      DeviceDiagnosticsService,
      PinKeyCheckService,
    ]);
  });

  it('применяет глобальный фильтр исключений к ответам', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0);

    // Провайдеры APP_FILTER не извлекаются из контейнера по классу,
    // поэтому проверяем результат: неизвестный маршрут должен вернуться
    // в контрактном формате, а не в стандартном формате NestJS.
    const response = await fetch(`${await app.getUrl()}/api/no-such-route`);
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(404);
    expect(body.code).toBe('common.notFound');

    await app.close();
  });
});
