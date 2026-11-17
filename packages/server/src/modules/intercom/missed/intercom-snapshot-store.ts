import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { StorageSweepPreview } from '@reflex/shared';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { CoalescedTask } from '../../../common/lifecycle/coalesced-task';
import { AppConfigService } from '../../../config/app-config.service';
import { FREE_DISK_SPACE, type FreeDiskSpace } from '../../devices/events/passage-photo-storage';
import {
  DAY_MS,
  measureDayFolders,
  type DayFoldersMeasure,
  previewDaysPastCutoff,
  removeDaysPastCutoff,
  SweepListeners,
} from '../../storage/day-folders';
import { StorageFilesRegistry, type MeasuredFileStore } from '../../storage/storage-files.registry';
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

/** Хранилище снимков при выключенной домофонии: пусто, удалять нечего, уборки не бывает. */
const FROZEN_STORE: MeasuredFileStore = {
  measure: () => Promise.resolve({ files: 0, bytes: 0, oldestDay: null, days: [] }),
  previewSweep: () => Promise.resolve(null),
  onSwept: () => () => undefined,
};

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
export class IntercomSnapshotStore implements OnModuleInit, OnModuleDestroy, MeasuredFileStore {
  private readonly logger = new Logger(IntercomSnapshotStore.name);
  private readonly root: string;
  private readonly work = new BackgroundWork();
  private readonly sweeps = new CoalescedTask(this.work, () => this.sweepLogged());
  private readonly swept = new SweepListeners();
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private free: { bytes: number; at: number } | null = null;
  private lowSpace = false;

  private readonly intercomEnabled: boolean;

  constructor(
    config: AppConfigService,
    private readonly storageSettings: StorageSettingsService,
    @Inject(INTERCOM_SNAPSHOT_SETTINGS) private readonly settings: IntercomSnapshotSettings,
    @Inject(FREE_DISK_SPACE) private readonly freeDiskSpace: FreeDiskSpace,
    private readonly files: StorageFilesRegistry,
  ) {
    this.root = config.intercomSnapshotsDir;
    this.intercomEnabled = config.intercomEnabled;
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
    if (!this.intercomEnabled) {
      // Домофония выключена (ADR-0052): снимки заморожены. Обзор и прогноз хранения их не
      // видят (пустое хранилище), уборки нет — ни по таймеру, ни при смене срока.
      this.files.register('intercomSnapshots', FROZEN_STORE);
      return;
    }
    this.files.register('intercomSnapshots', this);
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
    try {
      return await removeDaysPastCutoff(this.root, sweepCutoff(this.retentionDays, now));
    } finally {
      this.swept.notify();
    }
  }

  /** Что удалила бы уборка с этим сроком — те же дни, что у `sweep` (шаг 233). Только чтение. */
  previewSweep(retentionDays: number, now: number = Date.now()): Promise<StorageSweepPreview | null> {
    return previewDaysPastCutoff(this.root, sweepCutoff(retentionDays, now));
  }

  /** Файлов, байт и самый старый день снимков (шаг 233). Только чтение. */
  measure(): Promise<DayFoldersMeasure> {
    return measureDayFolders(this.root);
  }

  /** Зовётся после каждого прохода уборки (кэш замера места сбрасывается, шаг 233). */
  onSwept(listener: () => void): () => void {
    return this.swept.add(listener);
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

/**
 * Граница уборки для срока: снимки раньше неё удаляются. Одна функция для `sweep`
 * и `previewSweep` (шаг 233): предпросмотр не разойдётся с удалением. Срок не
 * бывает нулевым (7…1095); 0 — «граница в прошлом»: не удаляется ничего.
 */
function sweepCutoff(retentionDays: number, now: number): number {
  return retentionDays > 0 ? now - retentionDays * DAY_MS : Number.NEGATIVE_INFINITY;
}
