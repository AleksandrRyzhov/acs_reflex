import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  type ActivateDto,
  type ReplaceLicenseDto,
  type SetupDto,
  type SystemStage,
} from '@reflex/shared';
import type { User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../common/events/outbox-poker';
import { withDomainEvents } from '../../common/events/with-domain-events';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { AuditWriter, type AuditRequestContext } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { LicenseService } from './license.service';
import { seedInitialData } from './activation.seed';
import { setupCodeMatches } from './setup-code';

/** Откуда пришёл запрос активации — для лимита попыток и журнала. */
export interface ActivationRequestContext extends AuditRequestContext {
  readonly ipAddress?: string;
}

@Injectable()
export class ActivationService {
  private readonly logger = new Logger(ActivationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly license: LicenseService,
    private readonly passwords: PasswordService,
    private readonly rateLimit: RateLimitService,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /**
   * Этап, на котором находится система. Из состояния в памяти — без
   * запроса к БД: ActivationGuard спрашивает его на каждом запросе.
   *
   * Различает виды «не готова»: лицензии нет вовсе (продажа ПО без
   * оборудования), лицензия есть, но администратора ещё не создали, и
   * лицензия не подходит к оборудованию до создания администратора.
   */
  async stage(): Promise<SystemStage> {
    const state = this.license.getState();
    if (!state.licensed) return 'activation';
    if (!state.hasSuperadmin) return state.activated ? 'setup' : 'relicense';
    return 'ready';
  }

  /**
   * Первоначальная настройка фабрично активированного устройства.
   *
   * Лицензия уже записана на производстве, поэтому здесь создаётся
   * только администратор и справочники. Пароль задаёт заказчик —
   * вендор его не знает и знать не должен. Право на настройку
   * подтверждает код с наклейки устройства: без него администратором
   * стал бы первый, кто откроет адрес устройства в сети.
   */
  async setup(dto: SetupDto, context: ActivationRequestContext = {}): Promise<void> {
    const state = this.license.getState();
    if (!state.licensed) throw new AppException('license.notActivated');
    if (!state.activated) throw new AppException('license.restricted');

    // Подбор кода — тот же перебор, что и пароля: общий лимит с адреса.
    await this.rateLimit.checkLogin(context.ipAddress);
    const license = await this.prisma.license.findUnique({ where: { id: 1 }, select: { setupCodeHash: true } });
    if (!license?.setupCodeHash) {
      // Администратор уже создан (код погашен) или код не выпускали.
      if (state.hasSuperadmin) throw new AppException('license.alreadyActivated');
      throw new AppException('license.setupCodeMissing');
    }
    if (!setupCodeMatches(dto.setupCode, license.setupCodeHash)) {
      await this.rateLimit.recordAttempt(context.ipAddress);
      throw new AppException('license.setupCodeInvalid', undefined, {
        fieldErrors: { setupCode: formatErrorMessage('license.setupCodeInvalid') },
      });
    }

    // Хэширование — до транзакции (сотни миллисекунд процессора Pi).
    const passwordHash = await this.passwords.hash(dto.password);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Повторная проверка внутри транзакции: между проверкой кода и
      // началом транзакции могла пройти другая настройка.
      if (await tx.user.findFirst({ where: { isSuperadmin: true }, select: { id: true } })) {
        throw new AppException('license.alreadyActivated');
      }

      const superadmin = await seedInitialData(tx, { login: dto.login, passwordHash });
      // Код одноразовый: администратор создан — больше код ничего не открывает.
      await tx.license.update({ where: { id: 1 }, data: { setupCodeHash: null } });
      await this.writeActivated(tx, superadmin, context);
      return { result: undefined };
    });

    await this.license.refresh();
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
  async activate(dto: ActivateDto, context: ActivationRequestContext = {}): Promise<void> {
    if (this.license.getState().licensed) {
      throw new AppException('license.alreadyActivated');
    }

    const passwordHash = await this.passwords.hash(dto.password);

    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      // Повторная проверка внутри транзакции: между getState и началом
      // транзакции могла пройти другая активация.
      if (await tx.license.findUnique({ where: { id: 1 }, select: { id: true } })) {
        throw new AppException('license.alreadyActivated');
      }

      await this.license.activate(dto.licenseKey, tx);
      const superadmin = await seedInitialData(tx, { login: dto.login, passwordHash });
      await this.writeActivated(tx, superadmin, context);
      return { result: undefined };
    });

    // Состояние перечитывается после коммита: до него в БД
    // ещё нет строки лицензии.
    await this.license.refresh();

    this.logger.log('Система активирована');
  }

  /**
   * Замена ключа (ADR-0027): после замены оборудования, окончания
   * grace-периода или переноса на новую плату. Данные и учётные записи
   * остаются, система выходит из ограниченного режима.
   */
  async replace(dto: ReplaceLicenseDto, context: ActivationRequestContext = {}): Promise<void> {
    const licenseId = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const id = await this.license.replace(dto.licenseKey, tx);
      await this.audit.write(tx, {
        type: 'system.licenseReplaced',
        actor: null,
        context,
        params: { licenseId: id },
      });
      return { result: id };
    });

    await this.license.refresh();
    this.logger.log(`Установлен новый лицензионный ключ ${licenseId}`);
  }

  private async writeActivated(
    tx: TransactionClient,
    superadmin: User,
    context: ActivationRequestContext,
  ): Promise<void> {
    await this.audit.write(tx, {
      type: 'system.activated',
      actor: superadmin,
      context,
      target: { user: { id: superadmin.id, login: superadmin.login } },
    });
  }
}
