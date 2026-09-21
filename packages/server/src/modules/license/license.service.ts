import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import type { PrismaLike } from '../../database/transaction.types';
import { HwidService } from './hwid.service';
import { HWID_GRACE_DAYS, type Hwid, type HwidComponent } from './hwid.types';
import { LicenseFormatError, loadPublicKey, verifyLicense } from './license.format';

/** Состояние лицензии, каким его видит остальное приложение. */
export interface LicenseState {
  activated: boolean;
  organization?: string;
  /** Оборудование частично заменено — работаем, но предупреждаем. */
  degraded: boolean;
  /** Какие компоненты отпечатка изменились. */
  changedComponents: HwidComponent[];
  /** Сколько дней grace-периода осталось. */
  graceDaysLeft?: number;
}

@Injectable()
export class LicenseService implements OnModuleInit {
  private readonly logger = new Logger(LicenseService.name);
  private state: LicenseState = { activated: false, degraded: false, changedComponents: [] };

  constructor(
    private readonly prisma: PrismaService,
    private readonly hwidService: HwidService,
    private readonly config: AppConfigService,
  ) {}

  /** Проверка лицензии при старте — до того, как примем первый запрос. */
  async onModuleInit(): Promise<void> {
    await this.refresh();
  }

  /** Текущее состояние. Читается из памяти: вызывается на каждый запрос. */
  getState(): LicenseState {
    return this.state;
  }

  /** Отпечаток текущего оборудования — показывается на странице активации. */
  async currentHwid(): Promise<Hwid> {
    return this.hwidService.current();
  }

  /**
   * Перечитывает состояние из БД и сверяет отпечаток.
   *
   * Вызывается при старте и после активации.
   */
  async refresh(): Promise<LicenseState> {
    const license = await this.prisma.license.findUnique({ where: { id: 1 } });

    if (!license) {
      this.state = { activated: false, degraded: false, changedComponents: [] };
      this.logger.warn('Система не активирована');
      return this.state;
    }

    const actual = await this.hwidService.current();
    const match = this.hwidService.compare(
      {
        cpuSerial: license.hwidCpuSerial,
        mac: license.hwidMac,
        sdCid: license.hwidSdCid,
      },
      actual,
    );

    if (match.verdict === 'mismatch') {
      // Оборудование другое: скорее всего, SD-карту переставили
      // в чужую плату. Система уходит на страницу активации.
      this.state = { activated: false, degraded: false, changedComponents: match.changedComponents };
      this.logger.error(
        `Лицензия не соответствует оборудованию (совпало ${match.matched} из 3). Требуется активация.`,
      );
      return this.state;
    }

    if (match.verdict === 'degraded') {
      this.state = await this.handleDegraded(license.degradedSince, match.changedComponents);
      return this.state;
    }

    // Совпало полностью. Если раньше была деградация — сбрасываем:
    // заменённую деталь вернули на место.
    if (license.degradedSince) {
      await this.prisma.license.update({ where: { id: 1 }, data: { degradedSince: null } });
      this.logger.log('Оборудование снова соответствует лицензии');
    }

    this.state = {
      activated: true,
      degraded: false,
      changedComponents: [],
      ...(license.organization ? { organization: license.organization } : {}),
    };

    return this.state;
  }

  /**
   * Частичное совпадение: работаем, но с ограниченным сроком.
   *
   * Grace-период даёт время получить новый ключ, не останавливая
   * проходную. Отсчёт ведётся от первого обнаружения изменения,
   * а не от каждого запуска — иначе перезагрузкой его можно было бы
   * продлевать бесконечно.
   */
  private async handleDegraded(
    degradedSince: Date | null,
    changedComponents: HwidComponent[],
  ): Promise<LicenseState> {
    const since = degradedSince ?? new Date();

    if (!degradedSince) {
      await this.prisma.license.update({ where: { id: 1 }, data: { degradedSince: since } });
      this.logger.warn(
        `Обнаружена замена оборудования (${changedComponents.join(', ')}). ` +
          `Система работает ещё ${HWID_GRACE_DAYS} дней, затем потребуется новый ключ.`,
      );
    }

    const elapsedDays = Math.floor((Date.now() - since.getTime()) / 86_400_000);
    const daysLeft = HWID_GRACE_DAYS - elapsedDays;

    if (daysLeft <= 0) {
      this.logger.error('Grace-период после замены оборудования истёк. Требуется новый ключ.');
      return { activated: false, degraded: true, changedComponents };
    }

    return {
      activated: true,
      degraded: true,
      changedComponents,
      graceDaysLeft: daysLeft,
    };
  }

  /**
   * Меняет название организации.
   *
   * Название живёт в БД, а не в подписанном ключе: переименование
   * не должно требовать обращения к поставщику.
   */
  async setOrganization(organization: string): Promise<void> {
    const trimmed = organization.trim();

    await this.prisma.license.update({
      where: { id: 1 },
      data: { organization: trimmed === '' ? null : trimmed },
    });

    await this.refresh();
  }

  /**
   * Проверяет ключ и сохраняет лицензию.
   *
   * Вызывается из транзакции активации: сюда передаётся tx, чтобы
   * создание лицензии, администратора и сидирование справочников
   * были одной атомарной операцией.
   */
  async activate(licenseKey: string, tx: PrismaLike): Promise<void> {
    const publicKeyBase64 = this.config.licensePublicKey;
    if (!publicKeyBase64) {
      // Сборка без публичного ключа не может проверить ни один ключ.
      // Это ошибка сборки, а не действий пользователя.
      this.logger.error('LICENSE_PUBLIC_KEY не задан — проверка лицензий невозможна');
      throw new AppException('license.invalidKey');
    }

    let payload;
    try {
      payload = verifyLicense(licenseKey, loadPublicKey(publicKeyBase64));
    } catch (error) {
      if (error instanceof LicenseFormatError) {
        throw new AppException('license.invalidKey', undefined, { cause: error });
      }
      throw error;
    }

    const actual = await this.hwidService.current();
    const match = this.hwidService.compare(payload.hwid, actual);

    if (match.verdict === 'mismatch') {
      throw new AppException('license.hardwareMismatch');
    }

    await tx.license.create({
      data: {
        id: 1,
        licenseKey,
        licenseId: payload.id,
        hwidCpuSerial: payload.hwid.cpuSerial,
        hwidMac: payload.hwid.mac,
        hwidSdCid: payload.hwid.sdCid,
        // Активация на частично изменённом оборудовании сразу
        // начинает отсчёт grace-периода.
        degradedSince: match.verdict === 'degraded' ? new Date() : null,
      },
    });
  }
}

