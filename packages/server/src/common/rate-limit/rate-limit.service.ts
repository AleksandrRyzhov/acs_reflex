import { Injectable } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { PrismaService } from '../../database/prisma.service';

/** Окно, за которое считаются попытки входа. */
const WINDOW_MS = 15 * 60 * 1000;

/** Возраст записей, после которого они больше не нужны даже для истории. */
const CLEANUP_AGE_MS = 60 * 60 * 1000;

/** С этой попытки в окне включается блокировка. */
const MAX_ATTEMPTS = 5;

/** За каждую попытку сверх разрешённых — плюс минута блокировки. */
const PENALTY_SECONDS_PER_ATTEMPT = 60;

/**
 * Rate limiting на вход: не более {@link MAX_ATTEMPTS} попыток за 15 минут
 * с одного IP, дальше — блокировка на растущий интервал.
 *
 * Источник истины — память процесса (Map), не БД на каждый запрос: сервер
 * один, процесс один, гонок между инстансами нет. В LoginAttempt попытки
 * пишутся параллельно — при первом обращении к IP после перезапуска
 * процесса (Map пуста) счётчик один раз подтягивается оттуда, дальше
 * снова читается из памяти.
 */
@Injectable()
export class RateLimitService {
  private readonly attempts = new Map<string, number[]>();

  // Необязательный: unit-тесты создают сервис без Prisma (`new RateLimitService()`)
  // и проверяют только логику лимита в памяти, без обращения к БД.
  constructor(private readonly prisma?: PrismaService) {}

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
    if (recentCount >= MAX_ATTEMPTS) {
      throw new AppException('auth.tooManyAttempts', { seconds: recentCount * PENALTY_SECONDS_PER_ATTEMPT });
    }
  }

  /**
   * Регистрирует попытку входа: и в памяти (источник истины для checkLogin),
   * и в БД (для интеграционного теста и восстановления после перезапуска).
   *
   * Вызывать последним в `login` — после успешного создания сессии,
   * иначе повторный клик/перезагрузка страницы сожжёт лимит впустую.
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
      where: { ipAddress, lastAttempt: { gt: new Date(Date.now() - WINDOW_MS) } },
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
    return this.countRecent(ipAddress) === MAX_ATTEMPTS;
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

  /** Число попыток этого IP за последние 15 минут (не старше {@link WINDOW_MS}). */
  private countRecent(ipAddress: string): number {
    const now = Date.now();
    const list = this.attempts.get(ipAddress) ?? [];
    const recent = list.filter((timestamp) => now - timestamp < WINDOW_MS);
    this.attempts.set(ipAddress, recent);
    return recent.length;
  }

  private async cleanupOldRecords(): Promise<void> {
    await this.prisma?.loginAttempt.deleteMany({
      where: { lastAttempt: { lt: new Date(Date.now() - CLEANUP_AGE_MS) } },
    });
  }
}
