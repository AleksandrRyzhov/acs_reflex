import { Injectable, Logger } from '@nestjs/common';
import { AppException, type ActivateDto } from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';
import { LicenseService } from './license.service';
import { seedInitialData } from './activation.seed';

@Injectable()
export class ActivationService {
  private readonly logger = new Logger(ActivationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly license: LicenseService,
  ) {}

  /**
   * Активирует систему: проверяет ключ, создаёт главного администратора
   * и заполняет справочники начальными значениями.
   *
   * Всё выполняется одной транзакцией. Частичная активация недопустима:
   * система с лицензией, но без администратора окажется недоступной
   * никому, и починить её можно будет только через psql.
   */
  async activate(dto: ActivateDto): Promise<void> {
    if (this.license.getState().activated) {
      throw new AppException('license.alreadyActivated');
    }

    await this.prisma.$transaction(async (tx) => {
      // Повторная проверка внутри транзакции: между вызовом getState
      // и началом транзакции могла пройти другая активация.
      const existing = await tx.license.findUnique({ where: { id: 1 } });
      if (existing) {
        throw new AppException('license.alreadyActivated');
      }

      await this.license.activate(dto.licenseKey, tx);
      await seedInitialData(tx, { login: dto.login, password: dto.password });
    });

    // Состояние перечитывается после коммита: до него в БД
    // ещё нет строки лицензии.
    await this.license.refresh();

    this.logger.log('Система активирована');
  }
}
