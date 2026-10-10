import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';

interface LoginLimits {
  /** Окно, за которое считаются попытки входа. */
  windowMs: number;
  /** С этой попытки в окне включается блокировка. */
  maxAttempts: number;
}

/** Боевой лимит — для production и тестов. */
const STRICT_LIMITS: LoginLimits = { windowMs: 15 * 60 * 1000, maxAttempts: 5 };

/**
 * Лимит для development: перезапуски `bun run dev` и серии `ui:check`
 * иначе упираются в блокировку на 15 минут. Лимит не отключён совсем,
 * чтобы блокировку по-прежнему можно было увидеть руками.
 */
const DEVELOPMENT_LIMITS: LoginLimits = { windowMs: 60 * 1000, maxAttempts: 50 };

/** Возраст записей, после которого они больше не нужны даже для истории. */
const CLEANUP_AGE_MS = 60 * 60 * 1000;

/** За каждую попытку сверх разрешённых — плюс минута блокировки. */
const PENALTY_SECONDS_PER_ATTEMPT = 60;

/**
 * Во сколько раз неудач одной учётки за окно больше, чем попыток с одного
 * адреса: учётку пробуют с разных адресов (в локальной сети адрес меняется
 * руками), а легитимный оператор, ошибаясь, расходует лимит адреса раньше.
 * В production — 10 неудач одного логина за 15 минут.
 */
const ACCOUNT_FAILURES_FACTOR = 2;

/**
 * Rate limiting на вход: не более `maxAttempts` попыток за окно с одного IP,
 * дальше — блокировка на растущий интервал. В production и тестах —
 * 5 попыток за 15 минут, в development — {@link DEVELOPMENT_LIMITS}.
 *
 * Источник истины — память процесса (Map), не БД на каждый запрос: сервер
 * один, процесс один, гонок между инстансами нет. В LoginAttempt попытки
 * пишутся параллельно — при первом обращении к IP после перезапуска
 * процесса (Map пуста) счётчик один раз подтягивается оттуда, дальше
 * снова читается из памяти.
 *
 * Засчитываются только неудачи: успешный вход лимит не тратит — иначе пост
 * охраны с пересменкой (или терминальный сервер, NAT — все с одного адреса)
 * на шестом входе за 15 минут получал бы отказ с верным паролем.
 *
 * Отдельно считаются неудачи по учётке (`checkAccount`/`recordAccountFailure`):
 * лимит по адресу перебор одной учётки с разных адресов не видит. Только
 * память: после перезапуска счёт начинается заново — лимит по адресу из БД
 * остаётся первой линией.
 */
@Injectable()
export class RateLimitService {
  private readonly attempts = new Map<string, number[]>();
  /** Неудачные входы по логину (в нижнем регистре) — время каждой. */
  private readonly accountFailures = new Map<string, number[]>();
  private readonly limits: LoginLimits;

  // Оба необязательные: unit-тесты создают сервис без Prisma и конфигурации
  // (`new RateLimitService()`) и проверяют логику боевого лимита в памяти.
  constructor(
    private readonly prisma?: PrismaService,
    config?: AppConfigService,
  ) {
    this.limits = config?.nodeEnv === 'development' ? DEVELOPMENT_LIMITS : STRICT_LIMITS;
  }

  /**
   * Бросает `auth.tooManyAttempts`, если лимит для этого IP исчерпан.
   * `ipAddress === undefined` — лимит не применяется (локальная разработка).
   */
  async checkLogin(ipAddress: string | undefined): Promise<void> {
    if (ipAddress === undefined) {
      return;
    }

    // Для этого IP в памяти ещё ничего нет — например, процесс только что
    // перезапустился. Подтягиваем счётчик из БД один раз, дальше источник
    // истины снова память: лишний поход в БД на каждый логин не нужен.
    if (!this.attempts.has(ipAddress) && this.prisma) {
      await this.loadFromDatabase(ipAddress);
    }

    const recentCount = this.countRecent(ipAddress);
    if (recentCount >= this.limits.maxAttempts) {
      // Блокировка не может длиться дольше окна: попытки из него уже выпадут.
      const seconds = Math.min(recentCount * PENALTY_SECONDS_PER_ATTEMPT, this.limits.windowMs / 1000);
      throw new AppException('auth.tooManyAttempts', { seconds });
    }
  }

  /**
   * Регистрирует неудачную попытку входа: и в памяти (источник истины для
   * checkLogin), и в БД (для восстановления после перезапуска).
   */
  async recordAttempt(ipAddress: string | undefined): Promise<void> {
    if (ipAddress !== undefined) {
      const list = this.attempts.get(ipAddress) ?? [];
      list.push(Date.now());
      this.attempts.set(ipAddress, list);
    }

    if (!this.prisma) {
      return;
    }

    await this.prisma.loginAttempt.create({ data: { ipAddress } });
    // Очистка старых записей асинхронная и не блокирует ответ — SD-карта
    // не должна получать лишнюю запись ради каждого логина.
    void this.cleanupOldRecords();
  }

  /** Восстанавливает счётчик попыток этого IP из БД (используется только при холодном старте). */
  private async loadFromDatabase(ipAddress: string): Promise<void> {
    if (!this.prisma) {
      return;
    }

    const records = await this.prisma.loginAttempt.findMany({
      where: { ipAddress, lastAttempt: { gt: new Date(Date.now() - this.limits.windowMs) } },
      select: { lastAttempt: true },
    });
    this.attempts.set(
      ipAddress,
      records.map((record) => record.lastAttempt.getTime()),
    );
  }

  /**
   * true — лимит превышен ровно этой попыткой (шаг 36: аудит пишет
   * `auth.tooManyAttempts` один раз в момент блокировки, а не на каждую
   * последующую попытку входа, пока блокировка ещё действует).
   *
   * Вызывать после `recordAttempt` текущей неудачной попытки.
   */
  isJustBlocked(ipAddress: string | undefined): boolean {
    if (ipAddress === undefined) return false;
    return this.countRecent(ipAddress) === this.limits.maxAttempts;
  }

  /**
   * Число попыток этого IP в текущем окне без побочных эффектов —
   * нужно аудиту (шаг 36), чтобы отличить первую неудачу в окне
   * (для неё пишется `auth.loginFailed`) от последующих (агрегируются
   * молча, чтобы перебор пароля не писал по строке на попытку).
   *
   * Вызывать до `recordAttempt` текущей попытки.
   */
  recentAttemptsCount(ipAddress: string | undefined): number {
    if (ipAddress === undefined) return 0;
    return this.countRecent(ipAddress);
  }

  /**
   * Бросает `auth.tooManyAttempts`, если учётку перебирают: неудач по этому
   * логину за окно не меньше предела — с любого адреса. Блокировка до тех
   * пор, пока самая старая неудача не выпадет из окна.
   */
  checkAccount(login: string): void {
    const recent = this.recentAccountFailures(login);
    if (recent.length < this.accountLimit()) return;

    const seconds = Math.max(1, Math.ceil((recent[0]! + this.limits.windowMs - Date.now()) / 1000));
    throw new AppException('auth.tooManyAttempts', { seconds });
  }

  /**
   * Засчитывает неудачный вход в учётку. `true` — предел достигнут именно
   * этой неудачей (аудит пишет блокировку один раз, как и по адресу).
   */
  recordAccountFailure(login: string): boolean {
    const key = login.toLowerCase();
    const recent = this.recentAccountFailures(login);
    recent.push(Date.now());
    this.accountFailures.set(key, recent);
    return recent.length === this.accountLimit();
  }

  private accountLimit(): number {
    return this.limits.maxAttempts * ACCOUNT_FAILURES_FACTOR;
  }

  /** Неудачи учётки за текущее окно; пустой список из памяти убирается. */
  private recentAccountFailures(login: string): number[] {
    const key = login.toLowerCase();
    const now = Date.now();
    const recent = (this.accountFailures.get(key) ?? []).filter((timestamp) => now - timestamp < this.limits.windowMs);
    if (recent.length === 0) this.accountFailures.delete(key);
    else this.accountFailures.set(key, recent);
    return recent;
  }

  /** Число попыток этого IP за текущее окно. */
  private countRecent(ipAddress: string): number {
    const now = Date.now();
    const list = this.attempts.get(ipAddress) ?? [];
    const recent = list.filter((timestamp) => now - timestamp < this.limits.windowMs);
    this.attempts.set(ipAddress, recent);
    return recent.length;
  }

  private async cleanupOldRecords(): Promise<void> {
    await this.prisma?.loginAttempt.deleteMany({
      where: { lastAttempt: { lt: new Date(Date.now() - CLEANUP_AGE_MS) } },
    });
  }
}
