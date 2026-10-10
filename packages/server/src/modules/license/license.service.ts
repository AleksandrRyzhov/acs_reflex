import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import type { PrismaLike } from '../../database/transaction.types';
import { HwidService } from './hwid.service';
import { HWID_GRACE_DAYS, type Hwid, type HwidComponent, type HwidMatch } from './hwid.types';
import { LicenseFormatError, loadPublicKey, verifyLicense, type LicensePayload } from './license.format';

/** Состояние лицензии, каким его видит остальное приложение. */
export interface LicenseState {
  /** Лицензия записана (строка `licenses` есть) — действует она или нет. */
  licensed: boolean;
  /** Лицензия действует: оборудование совпало, либо 2/3 в пределах grace-периода. */
  activated: boolean;
  /**
   * Ограниченный режим (ADR-0027): лицензия записана, но недействительна —
   * оборудование другое или grace-период истёк. Работают вход, журнал,
   * двери и отзыв доступа (`@AllowInRestrictedMode`), остальное закрыто.
   */
  restricted: boolean;
  /** Оборудование частично заменено — работаем, но предупреждаем. */
  degraded: boolean;
  /** Какие компоненты отпечатка изменились. */
  changedComponents: HwidComponent[];
  /** Сколько дней grace-периода осталось. */
  graceDaysLeft?: number;
  /** Главный администратор создан (система прошла первичную настройку). */
  hasSuperadmin: boolean;
}

/** Снимок, из которого состояние считается на каждый запрос. */
interface LicenseSnapshot {
  licensed: boolean;
  verdict: HwidMatch['verdict'] | null;
  changedComponents: HwidComponent[];
  degradedSince: Date | null;
  hasSuperadmin: boolean;
}

const DAY_MS = 86_400_000;

const EMPTY: LicenseSnapshot = {
  licensed: false,
  verdict: null,
  changedComponents: [],
  degradedSince: null,
  hasSuperadmin: false,
};

@Injectable()
export class LicenseService implements OnModuleInit {
  private readonly logger = new Logger(LicenseService.name);
  private snapshot: LicenseSnapshot = EMPTY;
  /** О том, что grace-период истёк на ходу, в лог пишется один раз. */
  private graceExpiryLogged = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hwidService: HwidService,
    private readonly config: AppConfigService,
  ) {}

  /** Проверка лицензии при старте — до того, как примем первый запрос. */
  async onModuleInit(): Promise<void> {
    await this.refresh();
  }

  /**
   * Текущее состояние. Считается из снимка в памяти на каждый вызов — без
   * запросов к БД: так grace-период заканчивается в свой день, а не при
   * следующем перезапуске (раньше система «вставала» только после
   * отключения питания — в самый неподходящий момент).
   */
  getState(): LicenseState {
    const { licensed, verdict, changedComponents, degradedSince, hasSuperadmin } = this.snapshot;
    if (!licensed) {
      return { licensed, activated: false, restricted: false, degraded: false, changedComponents, hasSuperadmin };
    }

    if (verdict === 'mismatch') {
      return { licensed, activated: false, restricted: true, degraded: false, changedComponents, hasSuperadmin };
    }

    if (verdict === 'degraded') {
      const since = degradedSince ?? new Date();
      const graceDaysLeft = HWID_GRACE_DAYS - Math.floor((Date.now() - since.getTime()) / DAY_MS);
      if (graceDaysLeft <= 0) {
        if (!this.graceExpiryLogged) {
          this.logger.error('Grace-период после замены оборудования истёк: ограниченный режим, нужен новый ключ.');
          this.graceExpiryLogged = true;
        }
        return { licensed, activated: false, restricted: true, degraded: true, changedComponents, graceDaysLeft: 0, hasSuperadmin };
      }
      return { licensed, activated: true, restricted: false, degraded: true, changedComponents, graceDaysLeft, hasSuperadmin };
    }

    return { licensed, activated: true, restricted: false, degraded: false, changedComponents: [], hasSuperadmin };
  }

  /** Ключ и дата его установки — для раздела «Система»; `null` — лицензии нет. */
  async details(): Promise<{ licenseId: string; activatedAt: Date } | null> {
    return this.prisma.license.findUnique({ where: { id: 1 }, select: { licenseId: true, activatedAt: true } });
  }

  /** Отпечаток текущего оборудования — показывается на странице активации. */
  async currentHwid(): Promise<Hwid> {
    return this.hwidService.current();
  }

  /**
   * Перечитывает лицензию и признак «администратор создан» из БД и сверяет
   * отпечаток. Вызывается при старте, после активации, настройки и замены
   * ключа — в остальное время состояние живёт в памяти.
   */
  async refresh(): Promise<LicenseState> {
    const [license, superadmin] = [
      await this.prisma.license.findUnique({ where: { id: 1 } }),
      await this.prisma.user.findFirst({ where: { isSuperadmin: true }, select: { id: true } }),
    ];
    const hasSuperadmin = superadmin !== null;
    this.graceExpiryLogged = false;

    if (!license) {
      this.snapshot = { ...EMPTY, hasSuperadmin };
      this.logger.warn('Система не активирована');
      return this.getState();
    }

    const match = this.hwidService.compare(
      { cpuSerial: license.hwidCpuSerial, mac: license.hwidMac, sdCid: license.hwidSdCid },
      await this.hwidService.current(),
    );

    let degradedSince = license.degradedSince;
    if (match.verdict === 'mismatch') {
      // Оборудование другое: скорее всего, SD-карту переставили в чужую плату.
      this.logger.error(
        `Лицензия не соответствует оборудованию (совпало ${match.matched} из 3): ограниченный режим, нужен новый ключ.`,
      );
    } else if (match.verdict === 'degraded') {
      // Отсчёт — от первого обнаружения, а не от каждого запуска: иначе
      // grace-период продлевался бы перезагрузкой.
      if (!degradedSince) {
        degradedSince = new Date();
        await this.prisma.license.update({ where: { id: 1 }, data: { degradedSince } });
        this.logger.warn(
          `Обнаружена замена оборудования (${match.changedComponents.join(', ')}). ` +
            `Система работает ещё ${HWID_GRACE_DAYS} дней, затем потребуется новый ключ.`,
        );
      }
    } else if (degradedSince) {
      // Совпало полностью — заменённую деталь вернули на место.
      degradedSince = null;
      await this.prisma.license.update({ where: { id: 1 }, data: { degradedSince: null } });
      this.logger.log('Оборудование снова соответствует лицензии');
    }

    this.snapshot = {
      licensed: true,
      verdict: match.verdict,
      changedComponents: match.verdict === 'exact' ? [] : match.changedComponents,
      degradedSince,
      hasSuperadmin,
    };
    return this.getState();
  }

  /**
   * Проверяет ключ и сохраняет лицензию.
   *
   * Вызывается из транзакции активации: сюда передаётся tx, чтобы
   * создание лицензии, администратора и сидирование справочников
   * были одной атомарной операцией.
   */
  async activate(licenseKey: string, tx: PrismaLike): Promise<void> {
    const { payload, match } = await this.verifyForThisHardware(licenseKey);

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

  /**
   * Заменяет ключ уже записанной лицензии (ADR-0027): после замены
   * оборудования, окончания grace-периода или переноса на новую плату.
   * Данные, администратор и код настройки остаются. Возвращает id нового
   * ключа — для журнала.
   *
   * Доказательство права на замену — сам ключ: он подписан вендором и
   * выдан на это оборудование. Действующую лицензию (3 из 3) не
   * заменяет никто — `license.notReplaceable`.
   */
  async replace(licenseKey: string, tx: PrismaLike): Promise<string> {
    const current = this.getState();
    if (!current.licensed) throw new AppException('license.notActivated');
    if (current.activated && !current.degraded) throw new AppException('license.notReplaceable');

    const { payload, match } = await this.verifyForThisHardware(licenseKey);

    await tx.license.update({
      where: { id: 1 },
      data: {
        licenseKey,
        licenseId: payload.id,
        hwidCpuSerial: payload.hwid.cpuSerial,
        hwidMac: payload.hwid.mac,
        hwidSdCid: payload.hwid.sdCid,
        activatedAt: new Date(),
        degradedSince: match.verdict === 'degraded' ? new Date() : null,
      },
    });
    return payload.id;
  }

  /** Подпись ключа и совпадение с текущим оборудованием (не меньше 2 из 3). */
  private async verifyForThisHardware(licenseKey: string): Promise<{ payload: LicensePayload; match: HwidMatch }> {
    const publicKeyBase64 = this.config.licensePublicKey;
    if (!publicKeyBase64) {
      // Сборка без публичного ключа не может проверить ни один ключ.
      // Это ошибка сборки, а не действий пользователя.
      this.logger.error('LICENSE_PUBLIC_KEY не задан — проверка лицензий невозможна');
      throw new AppException('license.invalidKey');
    }

    let payload: LicensePayload;
    try {
      payload = verifyLicense(licenseKey, loadPublicKey(publicKeyBase64));
    } catch (error) {
      if (error instanceof LicenseFormatError) {
        throw new AppException('license.invalidKey', undefined, { cause: error });
      }
      throw error;
    }

    const match = this.hwidService.compare(payload.hwid, await this.hwidService.current());
    if (match.verdict === 'mismatch') {
      throw new AppException('license.hardwareMismatch');
    }
    return { payload, match };
  }
}
