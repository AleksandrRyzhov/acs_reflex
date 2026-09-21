import { Injectable } from '@nestjs/common';

/** Зависимость второго уровня — проверяет транзитивный DI. */
@Injectable()
export class GateRepository {
  find(): string {
    return 'from-repository';
  }
}

/**
 * Сервис с внедрённой зависимостью через конструктор.
 * Работает только если emitDecoratorMetadata реально испускает типы параметров.
 */
@Injectable()
export class GateService {
  constructor(private readonly repository: GateRepository) {}

  probe(): string {
    return this.repository.find();
  }
}
