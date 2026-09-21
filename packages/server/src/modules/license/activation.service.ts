import { Injectable, Logger } from '@nestjs/common';
import { AppException, type ActivateDto, type SetupDto, type SystemStage } from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';
import { PasswordService } from '../auth/password.service';
import { LicenseService } from './license.service';
import { seedInitialData } from './activation.seed';

@Injectable()
export class ActivationService {
  private readonly logger = new Logger(ActivationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly license: LicenseService,
    private readonly passwords: PasswordService,
  ) {}

  /**
   * Этап, на котором находится система.
   *
   * Различает два вида «не готова»: лицензии нет вовсе (продажа ПО
   * без оборудования) и лицензия записана на производстве, но
   * администратора ещё не создали.
   */
  async stage(): Promise<SystemStage> {
    if (!this.license.getState().activated) return 'activation';

    // Лицензия есть — проверяем, настроена ли система.
    // Считаем по суперадмину, а не по любому пользователю: только он
    // создаётся при настройке и не может быть удалён.
    const superadmin = await this.prisma.user.findFirst({
      where: { isSuperadmin: true },
      select: { id: true },
    });

    return superadmin ? 'ready' : 'setup';
  }

  /**
   * Первоначальная настройка фабрично активированного устройства.
   *
   * Лицензия уже записана на производстве, поэтому здесь создаётся
   * только администратор и справочники. Пароль задаёт заказчик —
   * вендор его не знает и знать не должен.
   */
  async setup(dto: SetupDto): Promise<void> {
    if (!this.license.getState().activated) {
      throw new AppException('license.notActivated');
    }

    await this.prisma.$transaction(async (tx) => {
      // Повторная проверка внутри транзакции: между вызовом stage()
      // и началом транзакции могла пройти другая настройка.
      const existing = await tx.user.findFirst({ where: { isSuperadmin: true } });
      if (existing) {
        throw new AppException('license.alreadyActivated');
      }

      await seedInitialData(tx, this.passwords, { login: dto.login, password: dto.password });
    });

    this.logger.log('Система настроена: создан главный администратор');
  }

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
      await seedInitialData(tx, this.passwords, { login: dto.login, password: dto.password });
    });

    // Состояние перечитывается после коммита: до него в БД
    // ещё нет строки лицензии.
    await this.license.refresh();

    this.logger.log('Система активирована');
  }
}
