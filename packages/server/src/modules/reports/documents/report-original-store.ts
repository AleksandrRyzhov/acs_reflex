import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { ReportOriginalState, StorageSweepPreview } from '@reflex/shared';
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

/** DI-токен настроек хранилища оригиналов (тест подменяет порог места и интервал уборки). */
export const REPORT_ORIGINAL_SETTINGS = Symbol('REPORT_ORIGINAL_SETTINGS');

export type ReportOriginalSettings = {
  /** Меньше свободного места — оригинал не пишется: база на той же SD-карте (ADR-0041, п. 3). */
  minFreeBytes: number;
  /** Свободное место спрашивается у ОС не чаще, а не на каждую выгрузку. */
  freeSpaceCheckMs: number;
  /** Дни старше срока удаляются так часто; `0` — без таймера (тесты зовут `sweep`/`sweepSoon` сами). */
  sweepIntervalMs: number;
};

export const DEFAULT_REPORT_ORIGINAL_SETTINGS: ReportOriginalSettings = {
  minFreeBytes: 1024 * 1024 * 1024,
  freeSpaceCheckMs: 60_000,
  sweepIntervalMs: 60 * 60_000,
};
const EXTENSION = '.rxo';

/**
 * Зашифрованные оригиналы документов отчётов (шаг 208, ADR-0041):
 * `REPORT_ORIGINALS_DIR/ГГГГ/ММ/ДД/<номер>.rxo`, день — UTC от `generatedAt`
 * документа. Без БД: строка `report_documents` неизменяема, файл находится по
 * номеру и дате из неё. Старые дни удаляются папками, как кадры проходов
 * (`PassagePhotoStorage`). Хранилище не знает ключей — только шифротекст.
 *
 * Срок читается из `StorageSettingsService` при каждой операции (шаг 232, ADR-0047,
 * п. 3). Срок 0 — новые оригиналы не пишутся, а очередная уборка удаляет все
 * существующие; таймер работает и тогда: хранение можно включить в любой момент.
 */
@Injectable()
export class ReportOriginalStore implements OnModuleInit, OnModuleDestroy, MeasuredFileStore {
  private readonly logger = new Logger(ReportOriginalStore.name);
  private readonly root: string;
  private readonly work = new BackgroundWork();
  private readonly sweeps = new CoalescedTask(this.work, () => this.sweepLogged());
  private readonly swept = new SweepListeners();
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsubscribe: (() => void) | undefined;
  private free: { bytes: number; at: number } | null = null;
  private lowSpace = false;

  constructor(
    config: AppConfigService,
    private readonly storageSettings: StorageSettingsService,
    @Inject(REPORT_ORIGINAL_SETTINGS) private readonly settings: ReportOriginalSettings,
    @Inject(FREE_DISK_SPACE) private readonly freeDiskSpace: FreeDiskSpace,
    private readonly files: StorageFilesRegistry,
  ) {
    this.root = config.reportOriginalsDir;
  }

  /** Срок, действующий сейчас, в днях; `0` — не хранить. */
  private get retentionDays(): number {
    return this.storageSettings.current().reportOriginalsRetentionDays;
  }

  /** Оригиналы хранятся вообще (срок больше 0). */
  get enabled(): boolean {
    return this.retentionDays > 0;
  }

  onModuleInit(): void {
    this.files.register('reportOriginals', this);
    this.unsubscribe = this.storageSettings.onChange((prev, next) => {
      if (prev.reportOriginalsRetentionDays !== next.reportOriginalsRetentionDays) void this.sweepSoon();
    });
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

  /** Срок хранения документа; `null` — оригиналы не хранятся. */
  keptUntil(generatedAt: Date): Date | null {
    return this.enabled ? new Date(generatedAt.getTime() + this.retentionDays * DAY_MS) : null;
  }

  async state(number: string, generatedAt: Date, now: number = Date.now()): Promise<ReportOriginalState> {
    const until = this.keptUntil(generatedAt);
    if (until === null) return 'missing';
    // Старше срока — «удалён», даже если уборка ещё не дошла до его дня.
    if (until.getTime() <= now) return 'expired';
    try {
      await access(this.path(number, generatedAt));
      return 'available';
    } catch {
      return 'missing';
    }
  }

  /** Шифротекст или `null` — нет файла (вызывающий уже знает, что срок не вышел). */
  async read(number: string, generatedAt: Date): Promise<Buffer | null> {
    try {
      return await readFile(this.path(number, generatedAt));
    } catch {
      return null;
    }
  }

  /**
   * Пишет через временный файл и `rename`: оборванная запись не оставит
   * половину файла под настоящим именем. `false` — не записан: оригиналы
   * выключены или мало места.
   */
  async save(number: string, generatedAt: Date, sealed: Uint8Array, now: number = Date.now()): Promise<boolean> {
    if (!this.enabled || !(await this.hasSpace(now))) return false;
    const target = this.path(number, generatedAt);
    await mkdir(join(target, '..'), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, sealed);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return true;
  }

  /**
   * Удаляет папки дней старше срока целиком; пустые месяцы и годы — тоже. Возвращает
   * число дней. Срок 0 — граница «сейчас + сутки»: уходят все дни, включая сегодняшний.
   */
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

  /** Файлов, байт и самый старый день оригиналов (шаг 233). Только чтение. */
  measure(): Promise<DayFoldersMeasure> {
    return measureDayFolders(this.root);
  }

  /** Зовётся после каждого прохода уборки (кэш замера места сбрасывается, шаг 233). */
  onSwept(listener: () => void): () => void {
    return this.swept.add(listener);
  }

  private path(number: string, generatedAt: Date): string {
    const year = String(generatedAt.getUTCFullYear());
    const month = String(generatedAt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(generatedAt.getUTCDate()).padStart(2, '0');
    return join(this.root, year, month, day, `${number}${EXTENSION}`);
  }

  private async sweepLogged(): Promise<void> {
    try {
      const removed = await this.sweep();
      if (removed > 0) this.logger.log(`Report originals: removed ${removed} day(s) past the retention`);
    } catch (error) {
      this.logger.error('Report originals sweep failed', error instanceof Error ? error.stack : String(error));
    }
  }

  private async hasSpace(now: number): Promise<boolean> {
    if (this.free === null || now - this.free.at >= this.settings.freeSpaceCheckMs) {
      await mkdir(this.root, { recursive: true });
      this.free = { bytes: await this.freeDiskSpace(this.root), at: now };
    }
    const enough = this.free.bytes >= this.settings.minFreeBytes;
    // Смена состояния — одна строка, а не строка на каждую выгрузку.
    if (!enough && !this.lowSpace) {
      this.logger.warn(`Report originals are not kept: less than ${this.settings.minFreeBytes} bytes free in ${this.root}`);
    } else if (enough && this.lowSpace) {
      this.logger.log('Report originals are kept again: free space is back');
    }
    this.lowSpace = !enough;
    return enough;
  }
}

/**
 * Граница уборки для срока: документы раньше неё удаляются. Срок 0 — «сейчас +
 * сутки»: уходят все дни, включая сегодняшний. Одна функция для `sweep` и
 * `previewSweep` (шаг 233): предпросмотр не разойдётся с удалением.
 */
function sweepCutoff(retentionDays: number, now: number): number {
  return retentionDays > 0 ? now - retentionDays * DAY_MS : now + DAY_MS;
}
