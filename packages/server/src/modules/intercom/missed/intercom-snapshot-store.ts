import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { CoalescedTask } from '../../../common/lifecycle/coalesced-task';
import { AppConfigService } from '../../../config/app-config.service';
import { FREE_DISK_SPACE, type FreeDiskSpace } from '../../devices/events/passage-photo-storage';
import { StorageSettingsService } from '../../storage/storage-settings.service';

/** DI-токен настроек хранилища снимков (тест подменяет порог места и интервал уборки). */
export const INTERCOM_SNAPSHOT_SETTINGS = Symbol('INTERCOM_SNAPSHOT_SETTINGS');

export type IntercomSnapshotSettings = {
  /** Меньше свободного места — снимок не пишется: база на той же SD-карте. */
  minFreeBytes: number;
  /** Свободное место спрашивается у ОС не чаще. */
  freeSpaceCheckMs: number;
  /** Дни старше срока удаляются так часто; `0` — без таймера (тесты зовут `sweep`/`sweepSoon` сами). */
  sweepIntervalMs: number;
  /** Сколько ждать кадра с терминала, вместе с очередью устройства (шаг 217: 3 с). */
  takeTimeoutMs: number;
};

export const DEFAULT_INTERCOM_SNAPSHOT_SETTINGS: IntercomSnapshotSettings = {
  minFreeBytes: 1024 * 1024 * 1024,
  freeSpaceCheckMs: 60_000,
  sweepIntervalMs: 60 * 60_000,
  takeTimeoutMs: 3_000,
};

const DAY_MS = 24 * 60 * 60_000;

/**
 * Снимки звонящего у пропущенных вызовов (шаг 217):
 * `INTERCOM_SNAPSHOTS_DIR/ГГГГ/ММ/ДД/<id>.jpg`, день — UTC от `occurred_at`.
 * Каталоги 700, файлы 600: это лица посетителей. Старые дни удаляются папками,
 * как оригиналы отчётов (`ReportOriginalStore`); строка `intercom_missed_calls`
 * при этом не меняется. Снимок отвеченного вызова сюда не попадает (ADR-0033, п. 7).
 *
 * Срок читается из `StorageSettingsService` при каждой операции (шаг 232, ADR-0047,
 * п. 3): новый действует без перезапуска, а его смена сразу запускает уборку.
 */
@Injectable()
export class IntercomSnapshotStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomSnapshotStore.name);
  private readonly root: string;
  private readonly work = new BackgroundWork();
  private readonly sweeps = new CoalescedTask(this.work, () => this.sweepLogged());
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private free: { bytes: number; at: number } | null = null;
  private lowSpace = false;

  constructor(
    config: AppConfigService,
    private readonly storageSettings: StorageSettingsService,
    @Inject(INTERCOM_SNAPSHOT_SETTINGS) private readonly settings: IntercomSnapshotSettings,
    @Inject(FREE_DISK_SPACE) private readonly freeDiskSpace: FreeDiskSpace,
  ) {
    this.root = config.intercomSnapshotsDir;
  }

  /** Срок, действующий сейчас, в днях (не меньше 7 — `STORAGE_LIMITS`). */
  private get retentionDays(): number {
    return this.storageSettings.current().intercomSnapshotsRetentionDays;
  }

  /** Снимки хранятся вообще. Срок не бывает нулевым (ADR-0047, п. 1), проверка — на случай его смены. */
  get enabled(): boolean {
    return this.retentionDays > 0;
  }

  onModuleInit(): void {
    this.unsubscribe = this.storageSettings.onChange((prev, next) => {
      if (prev.intercomSnapshotsRetentionDays !== next.intercomSnapshotsRetentionDays) void this.sweepSoon();
    });
    // Таймер — всегда, а не только при включённых снимках: срок меняется на лету.
    if (this.settings.sweepIntervalMs <= 0) return;
    this.timer = setInterval(() => void this.sweepSoon(), this.settings.sweepIntervalMs);
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    this.unsubscribe?.();
    if (this.timer) clearInterval(this.timer);
    await this.work.stop();
  }

  /** Уборка сейчас в своей фоновой работе; вызовы во время прохода склеиваются в один следующий. */
  sweepSoon(): Promise<void> {
    return this.sweeps.trigger();
  }

  /** Снимок ещё в сроке хранения (файл мог и не записаться — это знает `has_snapshot`). */
  withinRetention(occurredAt: Date, now: number = Date.now()): boolean {
    return this.enabled && occurredAt.getTime() + this.retentionDays * DAY_MS > now;
  }

  /** JPEG или `null` — файла нет (удалён по сроку или не записан). */
  async read(id: string, occurredAt: Date): Promise<Buffer | null> {
    try {
      return await readFile(this.path(id, occurredAt));
    } catch {
      return null;
    }
  }

  /**
   * Через временный файл и `rename`: оборванная запись не оставит половину
   * снимка под настоящим именем. `false` — не записан: снимки выключены или
   * мало места. Ошибка диска — тоже `false`, в лог без содержимого.
   */
  async save(id: string, occurredAt: Date, jpeg: Uint8Array, now: number = Date.now()): Promise<boolean> {
    if (!this.enabled) return false;
    const target = this.path(id, occurredAt);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      if (!(await this.hasSpace(now))) return false;
      await mkdir(join(target, '..'), { recursive: true, mode: 0o700 });
      await writeFile(temp, jpeg, { mode: 0o600 });
      await rename(temp, target);
      return true;
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      this.logger.warn(`Intercom snapshot ${id} not saved: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** Удаляет папки дней старше срока целиком; пустые месяцы и годы — тоже. Возвращает число дней. */
  async sweep(now: number = Date.now()): Promise<number> {
    if (!this.enabled) return 0;
    const cutoff = now - this.retentionDays * DAY_MS;
    let removed = 0;
    for (const year of await folders(this.root)) {
      const yearPath = join(this.root, year);
      for (const month of await folders(yearPath)) {
        const monthPath = join(yearPath, month);
        for (const day of await folders(monthPath)) {
          const start = Date.UTC(Number(year), Number(month) - 1, Number(day));
          // Весь день старше границы: его последняя секунда раньше неё.
          if (start + DAY_MS > cutoff) continue;
          await rm(join(monthPath, day), { recursive: true, force: true });
          removed += 1;
        }
        await removeIfEmpty(monthPath);
      }
      await removeIfEmpty(yearPath);
    }
    return removed;
  }

  private path(id: string, occurredAt: Date): string {
    const year = String(occurredAt.getUTCFullYear());
    const month = String(occurredAt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(occurredAt.getUTCDate()).padStart(2, '0');
    return join(this.root, year, month, day, `${id}.jpg`);
  }

  private async sweepLogged(): Promise<void> {
    try {
      const removed = await this.sweep();
      if (removed > 0) this.logger.log(`Intercom snapshots: removed ${removed} day(s) past the retention`);
    } catch (error) {
      this.logger.error('Intercom snapshots sweep failed', error instanceof Error ? error.stack : String(error));
    }
  }

  private async hasSpace(now: number): Promise<boolean> {
    if (this.free === null || now - this.free.at >= this.settings.freeSpaceCheckMs) {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      this.free = { bytes: await this.freeDiskSpace(this.root), at: now };
    }
    const enough = this.free.bytes >= this.settings.minFreeBytes;
    // Смена состояния — одна строка, а не строка на каждый вызов.
    if (!enough && !this.lowSpace) {
      this.logger.warn(`Intercom snapshots are not kept: less than ${this.settings.minFreeBytes} bytes free in ${this.root}`);
    } else if (enough && this.lowSpace) {
      this.logger.log('Intercom snapshots are kept again: free space is back');
    }
    this.lowSpace = !enough;
    return enough;
  }
}

/** Папки только из цифр: остальное в каталоге — не наше, не удаляем. */
async function folders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && /^\d{1,4}$/.test(entry.name)).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function removeIfEmpty(dir: string): Promise<void> {
  try {
    if ((await readdir(dir)).length === 0) await rm(dir, { recursive: true, force: true });
  } catch {
    // Уже нет или не читается — убирать нечего.
  }
}
