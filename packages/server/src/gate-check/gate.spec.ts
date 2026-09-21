import 'reflect-metadata';

import { describe, expect, it } from 'bun:test';
import { Test } from '@nestjs/testing';
import { GateController } from './gate.controller';
import { GateModule } from './gate.module';
import { GateRepository, GateService } from './gate.service';

/**
 * Закрепляет результат GATE-шага 3: NestJS работает на Bun.
 *
 * Тест защищает от регрессии при обновлении Bun или NestJS,
 * а также от случайного удаления опций декораторов из tsconfig
 * (см. docs/adr/0002-bun-nestjs-decorators.md).
 */
describe('GATE: NestJS на Bun', () => {
  it('собирает модуль и внедряет зависимости транзитивно', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GateModule],
    }).compile();

    const controller = moduleRef.get(GateController);
    const service = moduleRef.get(GateService);
    const repository = moduleRef.get(GateRepository);

    expect(controller).toBeInstanceOf(GateController);
    expect(service).toBeInstanceOf(GateService);
    expect(repository).toBeInstanceOf(GateRepository);

    // Значение проходит через всю цепочку DI: controller → service → repository
    expect(controller.probe()).toEqual({ di: 'from-repository', contract: 'ok' });
  });

  it('emitDecoratorMetadata испускает типы параметров конструктора', () => {
    const paramTypes = Reflect.getMetadata('design:paramtypes', GateService) as unknown[];

    // Без emitDecoratorMetadata здесь был бы undefined, и DI не смог бы
    // определить, что именно внедрять в конструктор.
    expect(paramTypes).toBeDefined();
    expect(paramTypes).toEqual([GateRepository]);
  });

  it('декораторы параметров маршрута извлекают аргументы', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GateModule],
    }).compile();

    const controller = moduleRef.get(GateController);

    expect(controller.echo('42', 'hello')).toEqual({ id: '42', q: 'hello' });
    expect(controller.echo('7')).toEqual({ id: '7', q: null });
  });
});
