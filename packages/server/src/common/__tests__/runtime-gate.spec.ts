import 'reflect-metadata';

import { describe, expect, it } from 'bun:test';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { AppConfigService } from '../../config/app-config.service';
import { HealthController } from '../../modules/health/health.controller';
import { DeviceDiagnosticsService } from '../../modules/devices/diagnostics/device-diagnostics.service';
import { DeviceClocks } from '../../modules/devices/runtime/device-clocks';

/**
 * Закрепляет результат GATE-шага 3: NestJS работает на Bun.
 *
 * Проверяется на настоящем AppModule, а не на учебном примере.
 * Тест защищает от регрессии при обновлении Bun или NestJS и от
 * случайного удаления опций декораторов из корневого tsconfig.json
 * (см. docs/adr/0002-bun-nestjs-decorators.md).
 */
describe('GATE: NestJS на Bun', () => {
  it('собирает корневой модуль и внедряет зависимости', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const config = moduleRef.get(AppConfigService);

    expect(controller).toBeInstanceOf(HealthController);
    expect(config).toBeInstanceOf(AppConfigService);

    // Значение проходит через DI: контроллер получил конфигурацию.
    const health = await controller.check();
    expect(health.status).toBe('ok');
    expect(health.environment).toBeString();

    await moduleRef.close();
  });

  it('emitDecoratorMetadata испускает типы параметров конструктора', () => {
    const paramTypes = Reflect.getMetadata('design:paramtypes', HealthController) as unknown[];

    // Без emitDecoratorMetadata здесь был бы undefined,
    // и DI не смог бы определить, что внедрять в конструктор.
    expect(paramTypes).toBeDefined();
    // DeviceClocks — доверие к часам в ответе health (шаг 97), DeviceDiagnosticsService — устройства (шаг 125).
    expect(paramTypes).toEqual([AppConfigService, DeviceClocks, DeviceDiagnosticsService]);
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
