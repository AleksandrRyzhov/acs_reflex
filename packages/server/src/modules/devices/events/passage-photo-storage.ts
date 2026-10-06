import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../../config/app-config.service';

/** DI token of the storage's limits (plan, «Эксплуатация»: constants with DI tokens). */
export const PASSAGE_PHOTO_SETTINGS = Symbol('PASSAGE_PHOTO_SETTINGS');

export type PassagePhotoSettings = {
  /**
   * A picture part bigger than this is not buffered from the stream at all.
   * The terminal sends 30–35 KB (recon `stream-pictures.log.md`) with its
   * «max picture size» set to unlimited; 512 KB bounds a runaway part.
   */
  maxPhotoBytes: number;
  /**
   * Less free space than this on the photos' disk — photos are not kept
   * (plan, «Кадры проходов»). The database lives on the same SD card: a full
   * disk would stop the journal of passages itself, which is kept forever.
   */
  minFreeBytes: number;
  /** Free space is asked of the OS at most this often, not per photo. */
  freeSpaceCheckMs: number;
  /** Days older than the retention are removed at most this often. */
  sweepIntervalMs: number;
  /**
   * The terminal's picture upload is read again this often after it was
   * brought to the switch — someone may switch it in the terminal's web page
   * (plan, «Настройки»: on save, on connect and hourly).
   */
  terminalRecheckMs: number;
  /** After a failed read or write of the terminal's setting. */
  terminalRetryMs: number;
};

export const DEFAULT_PASSAGE_PHOTO_SETTINGS: PassagePhotoSettings = {
  maxPhotoBytes: 512 * 1024,
  minFreeBytes: 1024 * 1024 * 1024,
  freeSpaceCheckMs: 60_000,
  sweepIntervalMs: 60 * 60_000,
  terminalRecheckMs: 60 * 60_000,
  terminalRetryMs: 60_000,
};

/** Free bytes for an unprivileged process on the disk of `dir` — a token, so tests can fill the disk. */
export const FREE_DISK_SPACE = Symbol('FREE_DISK_SPACE');
export type FreeDiskSpace = (dir: string) => Promise<number>;

export const SYSTEM_FREE_DISK_SPACE: FreeDiskSpace = async (dir) => {
  const stats = await statfs(dir);
  return stats.bavail * stats.bsize;
};

/**
 * Which event a photo belongs to. Not the photo's hash (the plan's first
 * idea): the photo comes in the stream, the row from the log search, and the
 * row cannot be updated afterwards (ban №4) — so the file is found from the
 * row itself (ADR-0017).
 *
 * `deviceTime` — the time the terminal gave the event. After a log reset the
 * numbers start again, so the number alone is not enough; the time tells the
 * epochs apart the way the unique key of terminal rows in `events` does.
 */
export type PassagePhotoKey = { deviceId: string; serialNo: bigint; deviceTime: Date };

/**
 * The key of a terminal row in `events`. The device's own time is `occurred_at`,
 * or `device_reported_at` when it was implausible and `occurred_at` got the
 * receive time — the stream gives the device's time in both cases. A row
 * without any device time (unreadable) has no photo.
 */
export function passagePhotoKeyOfRow(row: {
  deviceId: string;
  serialNo: bigint;
  occurredAt: Date;
  deviceReportedAt: Date | null;
}): PassagePhotoKey {
  return { deviceId: row.deviceId, serialNo: row.serialNo, deviceTime: row.deviceReportedAt ?? row.occurredAt };
}

/**
 * `ГГГГ/ММ/ДД/<device>_<serial>_<unix seconds>.jpg`, the day in UTC — like
 * the partitions of `events` (ADR-0015, п. 10): a day of the site's
 * zone may straddle two folders, which only moves its removal by hours.
 * Seconds: the terminal writes whole seconds, both in the stream and the log.
 */
export function passagePhotoRelativePath(key: PassagePhotoKey): string {
  const time = key.deviceTime;
  const day = [time.getUTCFullYear(), time.getUTCMonth() + 1, time.getUTCDate()].map((part, i) =>
    String(part).padStart(i === 0 ? 4 : 2, '0'),
  );
  return `${day.join('/')}/${key.deviceId}_${key.serialNo}_${Math.floor(time.getTime() / 1000)}.jpg`;
}

/**
 * - `saved`    — written;
 * - `exists`   — already there: the terminal re-sends undelivered events with
 *                their pictures on every reconnect (recon);
 * - `expired`  — older than the retention: the next sweep would delete it;
 * - `lowSpace` — below the free space threshold;
 * - `tooLarge` — over `maxPhotoBytes`.
 */
export type PassagePhotoSaveOutcome = 'saved' | 'exists' | 'expired' | 'lowSpace' | 'tooLarge';

const DAY_MS = 86_400_000;

/**
 * Passage photos on disk (step 102; plan, «Кадры проходов»):
 * `PASSAGE_PHOTOS_DIR/ГГГГ/ММ/ДД/…jpg`, removed by whole days older than
 * `PASSAGE_PHOTOS_RETENTION_DAYS`. No database: the row of the event is not
 * touched, the file is found by its key.
 *
 * Written through a temporary file and a rename: a cut write never leaves
 * half a JPEG under the right name (as PhotoStorage, ADR-0010).
 */
@Injectable()
export class PassagePhotoStorage {
  private readonly logger = new Logger(PassagePhotoStorage.name);
  private readonly root: string;
  private readonly retentionDays: number;
  private free: { bytes: number; at: number } | null = null;
  private lowSpaceSince: number | null = null;

  constructor(
    config: AppConfigService,
    @Inject(PASSAGE_PHOTO_SETTINGS) private readonly settings: PassagePhotoSettings,
    @Inject(FREE_DISK_SPACE) private readonly freeDiskSpace: FreeDiskSpace,
  ) {
    this.root = config.passagePhotosDir;
    this.retentionDays = config.passagePhotosRetentionDays;
  }

  absolutePath(key: PassagePhotoKey): string {
    return join(this.root, passagePhotoRelativePath(key));
  }

  /** The file of the key, or `null` — never taken, photos off, or removed by the retention. */
  async find(key: PassagePhotoKey): Promise<string | null> {
    const path = this.absolutePath(key);
    try {
      await access(path);
      return path;
    } catch {
      return null;
    }
  }

  /**
   * The key is older than the retention: its photo, if the terminal took
   * one, is swept or was never kept (step 104 — «удалён по сроку» in the
   * journal). Whether there was a photo at all is not known here.
   */
  isPastRetention(key: PassagePhotoKey, now: number = Date.now()): boolean {
    return key.deviceTime.getTime() < this.cutoff(now);
  }

  async save(key: PassagePhotoKey, jpeg: Uint8Array, now: number = Date.now()): Promise<PassagePhotoSaveOutcome> {
    if (jpeg.length > this.settings.maxPhotoBytes) return 'tooLarge';
    if (this.isPastRetention(key, now)) return 'expired';
    if (!(await this.hasSpace(now))) return 'lowSpace';
    if ((await this.find(key)) !== null) return 'exists';

    const target = this.absolutePath(key);
    await mkdir(join(target, '..'), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, jpeg);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    return 'saved';
  }

  /**
   * Removes the day folders older than the retention — whole folders, not
   * file by file (plan). Months and years left empty go too. Returns the
   * number of days removed.
   */
  async sweep(now: number = Date.now()): Promise<number> {
    const cutoff = this.cutoff(now);
    let removed = 0;
    for (const year of await this.folders(this.root)) {
      const yearPath = join(this.root, year);
      for (const month of await this.folders(yearPath)) {
        const monthPath = join(yearPath, month);
        for (const day of await this.folders(monthPath)) {
          const start = Date.UTC(Number(year), Number(month) - 1, Number(day));
          // The whole day is older than the cutoff: its last second is before it.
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

  /** Since when photos are not kept for lack of space; `null` — there is space (health, step 125). */
  lowSpace(): string | null {
    return this.lowSpaceSince === null ? null : new Date(this.lowSpaceSince).toISOString();
  }

  /** Photos taken before this are past the retention. */
  private cutoff(now: number): number {
    return now - this.retentionDays * DAY_MS;
  }

  private async hasSpace(now: number): Promise<boolean> {
    if (this.free === null || now - this.free.at >= this.settings.freeSpaceCheckMs) {
      await mkdir(this.root, { recursive: true });
      this.free = { bytes: await this.freeDiskSpace(this.root), at: now };
    }
    const enough = this.free.bytes >= this.settings.minFreeBytes;
    // A state change is one line (plan, «Логи»), not one per refused photo.
    if (!enough && this.lowSpaceSince === null) {
      this.lowSpaceSince = now;
      this.logger.warn(`Passage photos are not kept: less than ${this.settings.minFreeBytes} bytes free in ${this.root}`);
    } else if (enough && this.lowSpaceSince !== null) {
      this.lowSpaceSince = null;
      this.logger.log('Passage photos are kept again: free space is back');
    }
    return enough;
  }

  /** Folders named by digits only: anything else in the directory is not ours to delete. */
  private async folders(dir: string): Promise<string[]> {
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory() && /^\d{1,4}$/.test(entry.name)).map((entry) => entry.name);
    } catch {
      return [];
    }
  }
}

async function removeIfEmpty(dir: string): Promise<void> {
  try {
    if ((await readdir(dir)).length === 0) await rm(dir, { recursive: true, force: true });
  } catch {
    // Gone already, or not readable: nothing to tidy.
  }
}
