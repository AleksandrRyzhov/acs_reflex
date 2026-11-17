import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { dirname } from 'node:path';
import {
  BACKUP_STALE_HOURS,
  HEALTH_FATAL_PROBLEMS,
  STORAGE_FORECAST_RESERVE_BYTES,
  STORAGE_FORECAST_URGENT_DAYS,
  STORAGE_FORECAST_WARN_DAYS,
  type DevicesHealth,
  type HealthProblem,
  type HealthResponse,
  type HealthStatus,
} from '@reflex/shared';
import { APP_VERSION } from '../../common/version';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { DeviceDiagnosticsService } from '../devices/diagnostics/device-diagnostics.service';
import { FREE_DISK_SPACE, type FreeDiskSpace } from '../devices/events/passage-photo-storage';
import { DeviceClocks } from '../devices/runtime/device-clocks';
import { LicenseService } from '../license/license.service';
import { ServerHealthFeed } from '../notifications/router/server-health-feed';
import { MailState } from '../notifications/mail/mail-state';
import { TelegramBotState } from '../notifications/telegram/telegram-bot-state';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from '../personas/photo/photo-preview';
import { PinKeyCheckService } from '../personas/pin/pin-key-check.service';
import { BackupStatusService } from '../system/backup-status.service';
import { EventLoopLagMonitor } from '../system/event-loop/event-loop-lag-monitor';
import { EventsAutoArchive } from '../storage/events-auto-archive';
import { StorageForecastMonitor } from '../storage/storage-forecast-monitor';

/**
 * Меньше — предупреждение: тот же порог, ниже которого перестают сохраняться кадры проходов,
 * и он же — «карта заполнилась» в прогнозе (ADR-0048, п. 7).
 */
export const DISK_LOW_BYTES = STORAGE_FORECAST_RESERVE_BYTES;
/**
 * Меньше — сервер считается неработающим: на Pi база лежит на той же SD-карте,
 * и Postgres вот-вот перестанет принимать запись (журнал проходов, аудит).
 */
export const DISK_CRITICAL_BYTES = 256 * 1024 * 1024;
/** Дольше база не ответила на `SELECT 1` — недоступна: health не должен висеть вместе с ней. */
export const HEALTH_DATABASE_TIMEOUT_MS = 2_000;

/**
 * Health-check (шаг 81, «Обязательства фазы I»): база, место на диске, ключ
 * пин-кодов, генератор превью фото, часы, партиции журнала, лицензия, агрегаты
 * устройств (шаг 125) и Telegram-бот (шаг 159). Всё, кроме базы и диска, — из памяти: health
 * опрашивают часто, а запись и лишние запросы на Pi дороги.
 */
@Injectable()
export class HealthService implements OnModuleInit {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly license: LicenseService,
    private readonly clocks: DeviceClocks,
    private readonly devices: DeviceDiagnosticsService,
    private readonly pinKeyCheck: PinKeyCheckService,
    @Inject(PHOTO_PREVIEW_GENERATOR) private readonly preview: PhotoPreviewGenerator,
    @Inject(FREE_DISK_SPACE) private readonly freeDiskSpace: FreeDiskSpace,
    private readonly backupStatus: BackupStatusService,
    private readonly telegram: TelegramBotState,
    private readonly mail: MailState,
    private readonly feed: ServerHealthFeed,
    private readonly autoArchive: EventsAutoArchive,
    private readonly forecast: StorageForecastMonitor,
    private readonly eventLoopLag: EventLoopLagMonitor,
  ) {}

  /** Рассылка «проблемы сервера» (шаг 168) берёт тот же расчёт, без HTTP. */
  onModuleInit(): void {
    this.feed.provide(async (now) => (await this.check(now)).problems);
  }

  async check(now: Date = new Date()): Promise<HealthResponse> {
    const problems: HealthProblem[] = [];

    const database = await this.checkDatabase();
    if (!database.ok) problems.push('database.unavailable');

    const freeBytes = await this.freeBytes(this.config.photoStorageDir);
    const disk = {
      freeBytes,
      low: freeBytes !== null && freeBytes < DISK_LOW_BYTES,
      critical: freeBytes !== null && freeBytes < DISK_CRITICAL_BYTES,
      daysLeft: this.forecast.daysLeft(),
    };
    if (disk.critical) problems.push('disk.critical');
    else if (disk.low) problems.push('disk.low');
    // Прогноз (шаг 242, ADR-0048, п. 10) — пока место есть; кончилось — уже disk.low.
    else if (disk.daysLeft !== null && disk.daysLeft < STORAGE_FORECAST_URGENT_DAYS) problems.push('disk.fillingFast');
    else if (disk.daysLeft !== null && disk.daysLeft < STORAGE_FORECAST_WARN_DAYS) problems.push('disk.fillingSoon');

    if (this.pinKeyCheck.mismatch) problems.push('pinKey.mismatch');
    if (!this.preview.available) problems.push('photoPreview.unavailable');

    const serverClock = this.clocks.serverStatus();
    const clock = { trusted: serverClock.trusted, suspect: serverClock.suspect };
    if (!clock.trusted) problems.push('clock.untrusted');
    if (clock.suspect) problems.push('clock.suspect');

    const license = this.license.getState();
    if (license.restricted) problems.push('license.restricted');
    else if (license.degraded) problems.push('license.grace');

    // Состояние устройств без базы не прочитать: строки устройств — её.
    const devices = database.ok ? await this.devicesHealth(now) : null;
    if (devices) {
      if (devices.credentialsKeyMismatch) problems.push('deviceKey.mismatch');
      // Домофония выключена (ADR-0052) — проверки SIP нет (`DeviceDiagnosticsService` её и не считает).
      if (this.config.intercomEnabled && devices.sipNotRegistered) problems.push('intercom.sipNotRegistered');
      if (devices.eventsPartitionsAhead === null || devices.eventsPartitionsAhead < 1) problems.push('events.partitionsLow');
    }

    const backup = await this.checkBackup(now, problems);

    // Шаг 159 (ADR-0032, п. 10): из памяти, без имени бота и токена.
    if (this.telegram.keyMismatch) problems.push('telegram.keyMismatch');
    if (this.telegram.unreachable(now)) problems.push('telegram.unreachable');
    // Шаг 169: почта — так же, из памяти.
    if (this.mail.keyMismatch) problems.push('mail.keyMismatch');
    if (this.mail.authFailed()) problems.push('mail.authFailed');
    if (this.mail.unreachable(now)) problems.push('mail.unreachable');
    // Автоархив журнала (шаг 235): последняя его задача не удалась, повтор — следующей ночью.
    if (this.autoArchive.isFailing) problems.push('events.archiveFailing');

    return {
      status: statusOf(problems),
      problems,
      version: APP_VERSION,
      environment: this.config.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      database,
      disk,
      clock,
      devices,
      backup,
      // Шаг 252: только число — задержка цикла не проблема и не меняет status.
      eventLoop: this.eventLoopLag.current(),
    };
  }

  /**
   * Резервное копирование (шаг 83): копий нет, последняя попытка не удалась,
   * удачная копия старше BACKUP_STALE_HOURS — каждое своим кодом. Бэкап здесь
   * не ведётся (разработка) — ничего.
   */
  private async checkBackup(now: Date, problems: HealthProblem[]): Promise<HealthResponse['backup']> {
    const reading = await this.backupStatus.read();
    if (!reading.configured) return null;
    const status = reading.status;
    if (!status?.lastSuccessAt) {
      problems.push('backup.missing');
      return { lastSuccessAt: null, ok: status?.ok ?? false };
    }
    if (!status.ok) problems.push('backup.failed');
    if (now.getTime() - Date.parse(status.lastSuccessAt) > BACKUP_STALE_HOURS * 3_600_000) problems.push('backup.stale');
    return { lastSuccessAt: status.lastSuccessAt, ok: status.ok };
  }

  private async checkDatabase(): Promise<HealthResponse['database']> {
    const startedAt = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), HEALTH_DATABASE_TIMEOUT_MS);
    });
    try {
      const answered = await Promise.race([this.prisma.$queryRaw`SELECT 1`.then(() => true), timeout]);
      if (!answered) return { ok: false, latencyMs: null };
      return { ok: true, latencyMs: Math.round(performance.now() - startedAt) };
    } catch (error) {
      this.logger.warn(`Health: database unavailable (${error instanceof Error ? error.message : String(error)})`);
      return { ok: false, latencyMs: null };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Свободное место на диске каталога; каталога ещё нет (новая установка) —
   * ближайшего существующего родителя: health ничего не создаёт.
   */
  private async freeBytes(dir: string): Promise<number | null> {
    for (let current = dir; ; current = dirname(current)) {
      try {
        return await this.freeDiskSpace(current);
      } catch {
        if (dirname(current) === current) return null;
      }
    }
  }

  private async devicesHealth(now: Date): Promise<DevicesHealth | null> {
    try {
      return await this.devices.health(now.getTime());
    } catch (error) {
      // База ответила на SELECT 1 и тут же отказала: ответ health важнее подробностей.
      this.logger.warn(`Health: devices unavailable (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
  }
}

function statusOf(problems: readonly HealthProblem[]): HealthStatus {
  if (problems.some((problem) => HEALTH_FATAL_PROBLEMS.includes(problem))) return 'down';
  return problems.length > 0 ? 'degraded' : 'ok';
}
